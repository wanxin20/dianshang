import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { load, type CheerioAPI } from 'cheerio';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { log } from 'crawlee';
import { assertSafeTargetUrl } from '../security.js';
import type {
  AcquisitionChannel, ChannelDiscoveryResult, CollectorEngine, Ownership, PlatformId, ProductSnapshot, RobotsPolicy,
} from '../types.js';
import { extractChannelLinks } from './channel-discovery.js';
import { resolveCollectorEngine, resolveRobotsPolicy } from './engine.js';
import { extractProduct } from './product-parser.js';
import { assertRobotsAllowed, inspectRobots, isChallengePage, isErrorPageTitle } from './public-page.js';

const CHANNEL_READY_SELECTOR: Partial<Record<AcquisitionChannel, string>> = {
  amazon: '#productTitle, a[href*="/dp/"]',
  ebay: '#itemTitle, a[href*="/itm/"]',
  aliexpress: 'a[href*="/item/"]',
  google: '#search a, #rso a, a[href^="http"]',
  facebook: '[role="main"]',
  instagram: 'main, article',
  tiktok: '[data-e2e="browse-video"], a[href*="/view/product/"]',
};

export { resolveCollectorEngine, resolveRobotsPolicy };

export function browserCdpUrl(): string {
  return process.env.BROWSER_CDP_URL || 'http://127.0.0.1:9222';
}

export function browserChannel(): 'msedge' | 'chrome' | 'chromium' {
  const value = (process.env.BROWSER_CHANNEL || 'msedge').toLowerCase();
  return value === 'chrome' || value === 'chromium' || value === 'msedge' ? value : 'msedge';
}

export function browserProfileDir(): string {
  const configured = process.env.BROWSER_PROFILE_DIR;
  const directory = resolve(configured || `data/browser-profile-${browserChannel()}`);
  mkdirSync(directory, { recursive: true });
  return directory;
}

export function browserIsHeaded(): boolean {
  return process.env.BROWSER_HEADED !== 'false';
}

export function challengeWaitMs(): number {
  const parsed = Number.parseInt(process.env.BROWSER_CHALLENGE_WAIT_MS || '180000', 10);
  return Number.isFinite(parsed) ? Math.min(300_000, Math.max(0, parsed)) : 180_000;
}

export async function probeCdp(url = browserCdpUrl()): Promise<{ connected: boolean; browser?: string; cdpUrl: string }> {
  try {
    const response = await fetch(new URL('/json/version', url), { signal: AbortSignal.timeout(2_000) });
    if (!response.ok) return { connected: false, cdpUrl: url };
    const payload = await response.json() as { Browser?: string };
    return { connected: true, browser: payload.Browser, cdpUrl: url };
  } catch {
    return { connected: false, cdpUrl: url };
  }
}

async function applyRobotsPolicy(url: URL, policy: RobotsPolicy): Promise<void> {
  if (policy === 'fail_closed') {
    await assertRobotsAllowed(url);
    return;
  }
  const inspection = await inspectRobots(url);
  if (inspection.status !== 'allowed') {
    log.warning(`robots.txt ${inspection.status}，operator_recorded 继续用本机浏览器打开：${inspection.detail || url.href}`);
  }
}

async function waitForChannelContent(page: Page, channel?: AcquisitionChannel): Promise<void> {
  const selector = (channel && CHANNEL_READY_SELECTOR[channel]) || 'body';
  await page.waitForSelector(selector, { timeout: 20_000 }).catch(() => undefined);
}

async function waitForOperatorIfChallenged(page: Page): Promise<void> {
  const title = await page.title().catch(() => '');
  const bodyText = await page.locator('body').innerText({ timeout: 5_000 }).catch(() => '');
  if (!isChallengePage(title, page.url(), bodyText)) return;
  const waitMs = challengeWaitMs();
  if (waitMs <= 0) {
    throw new Error(`页面处于验证码或拦截状态: ${title || page.url()}。请在本机浏览器窗口中完成后重试。`);
  }
  try {
    await page.waitForFunction(() => {
      const current = (document.title || '').toLowerCase();
      return !/robot check|captcha|just a moment|access denied|unusual traffic|are you a robot|please verify|attention required/.test(current);
    }, { timeout: waitMs });
  } catch {
    throw new Error(`等待操作员处理验证码超时: ${title || page.url()}。请在已连接的本机浏览器窗口中完成后重新跑本批次。`);
  }
}

async function openOperatorBrowser(): Promise<{
  context: BrowserContext;
  attached: boolean;
  close: () => Promise<void>;
}> {
  const cdp = browserCdpUrl();
  const probe = await probeCdp(cdp);
  if (probe.connected) {
    const browser: Browser = await chromium.connectOverCDP(cdp);
    const context = browser.contexts()[0] ?? await browser.newContext();
    return {
      context,
      attached: true,
      close: async () => {
        await browser.close();
      },
    };
  }
  const channel = browserChannel();
  try {
    const context = await chromium.launchPersistentContext(browserProfileDir(), {
      headless: !browserIsHeaded(),
      channel: channel === 'chromium' ? undefined : channel,
      viewport: null,
      args: ['--disable-dev-shm-usage'],
    });
    return {
      context,
      attached: false,
      close: async () => {
        await context.close();
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `无法连接本机浏览器（${cdp}）。请先运行 scripts/start-operator-browser.ps1，需要复用日常登录态时加 -UseDefaultProfile（须先退出 Edge/Chrome）。${message}`,
    );
  }
}

async function runPlaywrightPages<T>(
  urls: string[],
  handle: (context: { $: CheerioAPI; page: Page; requestUrl: string; loadedUrl: string }) => Promise<T | undefined>,
  options: { rateLimitPerMinute?: number; channel?: AcquisitionChannel },
): Promise<{ values: Array<{ url: string; value?: T; error?: string }>; attached: boolean }> {
  const session = await openOperatorBrowser();
  const values: Array<{ url: string; value?: T; error?: string }> = [];
  const delayMs = Math.ceil(60_000 / Math.min(20, Math.max(1, options.rateLimitPerMinute ?? 6)));
  try {
    for (const [index, url] of urls.entries()) {
      if (index > 0) await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
      const page = await session.context.newPage();
      try {
        await assertSafeTargetUrl(url);
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
        await waitForChannelContent(page, options.channel);
        await waitForOperatorIfChallenged(page);
        const title = await page.title().catch(() => '');
        const loadedUrl = page.url();
        if (isErrorPageTitle(title)) throw new Error(`页面返回错误或拦截内容: ${title}`);
        const $ = load(await page.content());
        const value = await handle({ $, page, requestUrl: url, loadedUrl });
        values.push({ url, value });
      } catch (error) {
        values.push({ url, error: error instanceof Error ? error.message : String(error) });
      } finally {
        await page.close().catch(() => undefined);
      }
    }
  } finally {
    await session.close();
  }
  return { values, attached: session.attached };
}

export async function discoverPublicChannelWithBrowser(input: {
  channel: AcquisitionChannel;
  entryUrl: string;
  brand?: string;
  limit?: number;
  rateLimitPerMinute?: number;
  accessMode?: string;
  engine?: CollectorEngine;
}): Promise<ChannelDiscoveryResult> {
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const engine = resolveCollectorEngine(input.channel, input.accessMode, input.engine);
  const policy = resolveRobotsPolicy(engine, input.accessMode);
  const safeUrl = await assertSafeTargetUrl(input.entryUrl);
  await applyRobotsPolicy(safeUrl, policy);
  const { values } = await runPlaywrightPages([safeUrl.href], async ({ $, loadedUrl }) => (
    extractChannelLinks($, loadedUrl, input.channel, input.brand, limit)
  ), { rateLimitPerMinute: input.rateLimitPerMinute, channel: input.channel });
  const first = values[0];
  if (first?.error) throw new Error(first.error);
  return {
    channel: input.channel,
    entryUrl: safeUrl.href,
    items: first?.value ?? [],
    observedAt: new Date().toISOString(),
    parserVersion: 'channel-discovery-browser-v1',
  };
}

export async function collectPublicProductWithBrowser(input: {
  url: string;
  ownership: Ownership;
  platform?: PlatformId;
  channel?: AcquisitionChannel;
  rateLimitPerMinute?: number;
  accessMode?: string;
  engine?: CollectorEngine;
}): Promise<ProductSnapshot> {
  const results = await collectPublicProductsWithBrowser({
    urls: [input.url],
    ownership: input.ownership,
    platform: input.platform,
    channel: input.channel,
    rateLimitPerMinute: input.rateLimitPerMinute,
    accessMode: input.accessMode,
    engine: input.engine,
  });
  const first = results[0];
  if (!first) throw new Error('页面未返回可解析的商品数据');
  if (first.error) throw new Error(first.error);
  if (!first.snapshot) throw new Error('页面未返回可解析的商品数据');
  return first.snapshot;
}

export async function collectPublicProductsWithBrowser(input: {
  urls: string[];
  ownership: Ownership;
  platform?: PlatformId;
  channel?: AcquisitionChannel;
  rateLimitPerMinute?: number;
  accessMode?: string;
  engine?: CollectorEngine;
}): Promise<Array<{ url: string; snapshot?: ProductSnapshot; error?: string }>> {
  if (process.env.PUBLIC_PAGE_COLLECTION_ENABLED === 'false') throw new Error('公开页面采集功能已关闭');
  const engine = resolveCollectorEngine(input.channel || input.platform, input.accessMode, input.engine);
  const policy = resolveRobotsPolicy(engine, input.accessMode);
  const safeUrls: string[] = [];
  for (const raw of input.urls) {
    const safeUrl = await assertSafeTargetUrl(raw);
    await applyRobotsPolicy(safeUrl, policy);
    safeUrls.push(safeUrl.href);
  }
  const { values } = await runPlaywrightPages(safeUrls, async ({ $, loadedUrl }) => (
    extractProduct($, loadedUrl, input.ownership, input.platform)
  ), { rateLimitPerMinute: input.rateLimitPerMinute, channel: input.channel });
  return values.map((item) => ({ url: item.url, snapshot: item.value, error: item.error }));
}
