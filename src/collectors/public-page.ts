import { CheerioCrawler, Configuration, LogLevel, RequestList, log } from 'crawlee';
import type { CheerioAPI } from 'cheerio';
import { assertSafeTargetUrl, safeFetch } from '../security.js';
import type { Ownership, PlatformId, ProductSnapshot } from '../types.js';
import { extractProduct } from './product-parser.js';

function robotsRuleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const source = rulePath.replace(/[$]$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${source}${anchored ? '$' : ''}`).test(path);
}

export function robotsPathAllowed(robotsText: string, path: string, userAgent = 'CommercePilotBot/1.0'): boolean {
  const lines = robotsText.split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim()).filter(Boolean);
  const groups: Array<{ agents: string[]; rules: Array<{ allow: boolean; path: string }> }> = [];
  let group = { agents: [] as string[], rules: [] as Array<{ allow: boolean; path: string }> };
  const flush = () => {
    if (group.agents.length) groups.push(group);
    group = { agents: [], rules: [] };
  };
  for (const line of lines) {
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'user-agent') {
      if (group.rules.length) flush();
      group.agents.push(value.toLowerCase());
    } else if ((key === 'allow' || key === 'disallow') && value && group.agents.length) {
      group.rules.push({ allow: key === 'allow', path: value });
    }
  }
  flush();
  const agent = userAgent.toLowerCase();
  const applicable = groups.map((candidate) => {
    const specificity = Math.max(...candidate.agents.map((token) => token === '*' ? 0 : agent.includes(token) ? token.length : -1));
    return { ...candidate, specificity };
  }).filter((candidate) => candidate.specificity >= 0);
  const bestSpecificity = Math.max(...applicable.map((candidate) => candidate.specificity), -1);
  const rules = applicable.filter((candidate) => candidate.specificity === bestSpecificity).flatMap((candidate) => candidate.rules);
  const matches = rules
    .filter((rule) => robotsRuleMatches(rule.path, path))
    .sort((a, b) => b.path.replace(/[*$]/g, '').length - a.path.replace(/[*$]/g, '').length || Number(b.allow) - Number(a.allow));
  return matches[0]?.allow ?? true;
}

export function isErrorPageTitle(title: string): boolean {
  return /^(?:error page|access denied|robot check|captcha|just a moment|page not found|not found)\b|something went wrong/i.test(title.trim());
}

export function isChallengePage(title: string, url = '', bodyText = ''): boolean {
  const haystack = `${title} ${url} ${bodyText.slice(0, 2_000)}`.toLowerCase();
  return /robot check|captcha|just a moment|access denied|unusual traffic|are you a robot|please verify|attention required|cf-browser-verification|checkpoint/.test(haystack);
}

export type RobotsInspection = { status: 'allowed' | 'blocked' | 'unavailable'; detail?: string };

export async function inspectRobots(url: URL): Promise<RobotsInspection> {
  const robotsUrl = new URL('/robots.txt', url);
  const userAgent = process.env.COLLECTOR_USER_AGENT || 'CommercePilotBot/1.0';
  try {
    const response = await safeFetch(robotsUrl.href, { signal: AbortSignal.timeout(8_000), headers: { 'user-agent': userAgent } });
    if (response.status === 404 || response.status === 410) return { status: 'allowed' };
    if (response.status === 401 || response.status === 403) return { status: 'blocked', detail: '目标站点 robots.txt 拒绝自动采集' };
    if (!response.ok) return { status: 'unavailable', detail: `目标站点 robots.txt 暂时不可用（HTTP ${response.status}）` };
    const allowed = robotsPathAllowed(await response.text(), `${url.pathname}${url.search}`, userAgent);
    return allowed ? { status: 'allowed' } : { status: 'blocked', detail: '目标站点 robots.txt 不允许采集此路径' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: 'unavailable', detail: `无法核验目标站点 robots.txt：${message}` };
  }
}

export async function assertRobotsAllowed(url: URL): Promise<void> {
  const inspection = await inspectRobots(url);
  if (inspection.status === 'allowed') return;
  const detail = inspection.detail || '目标站点 robots.txt 不允许采集此路径';
  throw new Error(inspection.status === 'unavailable' ? `${detail}，已按默认拒绝策略停止` : detail);
}

export async function collectPublicProduct(input: { url: string; ownership: Ownership; platform?: PlatformId; rateLimitPerMinute?: number }): Promise<ProductSnapshot> {
  if (process.env.PUBLIC_PAGE_COLLECTION_ENABLED === 'false') throw new Error('公开页面采集功能已关闭');
  const safeUrl = await assertSafeTargetUrl(input.url);
  await assertRobotsAllowed(safeUrl);
  log.setLevel(LogLevel.WARNING);
  let snapshot: ProductSnapshot | undefined;
  let failure: Error | undefined;
  const requestList = await RequestList.open(null, [{ url: safeUrl.href, uniqueKey: `${safeUrl.href}#${Date.now()}` }], {
    persistStateKey: undefined,
  });
  const crawler = new CheerioCrawler({
    requestList,
    useSessionPool: false,
    maxConcurrency: 1,
    maxRequestsPerMinute: Math.min(30, Math.max(1, input.rateLimitPerMinute ?? 6)),
    maxRequestRetries: 2,
    requestHandlerTimeoutSecs: 45,
    maxRequestsPerCrawl: 1,
    preNavigationHooks: [async (_context, options) => {
      options.headers = { ...options.headers, 'user-agent': process.env.COLLECTOR_USER_AGENT || 'CommercePilotBot/1.0' };
      const beforeRedirect = options.hooks?.beforeRedirect ?? [];
      options.hooks = {
        ...options.hooks,
        beforeRedirect: [
          ...beforeRedirect,
          async (updatedOptions) => {
            if (!updatedOptions.url) throw new Error('重定向缺少目标地址');
            await assertSafeTargetUrl(updatedOptions.url.toString());
          },
        ],
      };
    }],
    async requestHandler({ $, request }) {
      snapshot = extractProduct($ as unknown as CheerioAPI, request.loadedUrl ?? request.url, input.ownership, input.platform);
      if (isErrorPageTitle(snapshot.title)) {
        throw new Error(`页面返回错误或拦截内容: ${snapshot.title}`);
      }
    },
    async failedRequestHandler({ request }, error) {
      failure = new Error(`采集失败 ${request.url}: ${error.message}`);
    },
  }, new Configuration({ persistStorage: false }));
  await crawler.run();
  if (failure) throw failure;
  if (!snapshot) throw new Error('页面未返回可解析的商品数据');
  return snapshot;
}
