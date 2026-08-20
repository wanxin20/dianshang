import { CheerioCrawler, Configuration, LogLevel, RequestList, log } from 'crawlee';
import type { CheerioAPI } from 'cheerio';
import { assertSafeTargetUrl } from '../security.js';
import type { AcquisitionChannel, ChannelDiscoveryItem, ChannelDiscoveryResult } from '../types.js';
import { channelDefinition, identifyChannelItem } from './channel-registry.js';
import { assertRobotsAllowed } from './public-page.js';

const TRACKING_PARAMS = new Set(['ref', 'ref_', 'tag', 'utm_source', 'utm_medium', 'utm_campaign', 'fbclid', 'gclid']);

function normalizeItemUrl(raw: string, base: URL): string | undefined {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:') return undefined;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) if (TRACKING_PARAMS.has(key) || key.startsWith('utm_')) url.searchParams.delete(key);
    return url.href;
  } catch {
    return undefined;
  }
}

function titleFor($: CheerioAPI, element: unknown): string | undefined {
  const node = element as Parameters<CheerioAPI>[0];
  const value = $(node).attr('aria-label') || $(node).attr('title') || $(node).find('img').attr('alt') || $(node).text();
  return value?.replace(/\s+/g, ' ').trim().slice(0, 500) || undefined;
}

export function extractChannelLinks($: CheerioAPI, entryUrl: string, channel: AcquisitionChannel, brand?: string, limit = 20): ChannelDiscoveryItem[] {
  const base = new URL(entryUrl);
  const definition = channelDefinition(channel);
  const items = new Map<string, ChannelDiscoveryItem>();
  const add = (raw: string | undefined, title?: string, imageUrl?: string, forceBrandScope = false) => {
    if (!raw || items.size >= limit) return;
    const url = normalizeItemUrl(raw, base);
    if (!url) return;
    const match = identifyChannelItem(channel, url);
    if (!match) return;
    const host = new URL(url).hostname;
    if (channel !== 'google' && !definition.hosts.some((pattern) => pattern.test(host))) return;
    const marketplace = ['amazon', 'ebay', 'walmart', 'tiktok', 'aliexpress'].includes(channel);
    const normalizedTitle = title?.replace(/\s+/g, ' ').trim() || '';
    const genericTitle = /^(view product|see (?:more )?(?:product )?details|learn more|shop now|add)$/i.test(normalizedTitle);
    if (!forceBrandScope && brand && marketplace && match.entityType === 'product' && normalizedTitle && !genericTitle) {
      const brandPattern = new RegExp(`(^|[^A-Za-z0-9])${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[^A-Za-z0-9]|$)`, 'i');
      if (!brandPattern.test(`${normalizedTitle} ${url}`)) return;
    }
    items.set(url, {
      channel,
      entityType: match.entityType,
      channelSubtype: match.subtype,
      url,
      title,
      brand,
      imageUrl: normalizeItemUrl(imageUrl || '', base),
      raw: { discoveredFrom: entryUrl, parser: 'channel-link-discovery-v1' },
    });
  };
  $('a[href]').each((_index, element) => add($(element).attr('href'), titleFor($, element), $(element).find('img').attr('src')));
  $('script[type="application/ld+json"]').each((_index, element) => {
    try {
      const queue: unknown[] = [JSON.parse($(element).text())];
      while (queue.length && items.size < limit) {
        const value = queue.shift();
        if (Array.isArray(value)) queue.push(...value);
        else if (value && typeof value === 'object') {
          const object = value as Record<string, unknown>;
          add(typeof object.url === 'string' ? object.url : undefined, typeof object.name === 'string' ? object.name : undefined, typeof object.image === 'string' ? object.image : undefined);
          queue.push(...Object.values(object));
        }
      }
    } catch { /* malformed vendor JSON */ }
  });
  if (!items.size) add(entryUrl, $('h1').first().text().trim() || $('title').text().trim(), undefined, true);
  return [...items.values()].slice(0, limit);
}

export async function discoverPublicChannel(input: { channel: AcquisitionChannel; entryUrl: string; brand?: string; limit?: number; rateLimitPerMinute?: number }): Promise<ChannelDiscoveryResult> {
  const limit = Math.min(100, Math.max(1, input.limit ?? 20));
  const safeUrl = await assertSafeTargetUrl(input.entryUrl);
  await assertRobotsAllowed(safeUrl);
  log.setLevel(LogLevel.WARNING);
  let items: ChannelDiscoveryItem[] | undefined;
  let failure: Error | undefined;
  const requestList = await RequestList.open(null, [{ url: safeUrl.href, uniqueKey: `${safeUrl.href}#discover-${Date.now()}` }], { persistStateKey: undefined });
  const crawler = new CheerioCrawler({
    requestList,
    useSessionPool: false,
    maxConcurrency: 1,
    maxRequestsPerMinute: Math.min(30, Math.max(1, input.rateLimitPerMinute ?? 6)),
    maxRequestRetries: 1,
    requestHandlerTimeoutSecs: 45,
    maxRequestsPerCrawl: 1,
    preNavigationHooks: [async (_context, options) => {
      options.headers = { ...options.headers, 'user-agent': process.env.COLLECTOR_USER_AGENT || 'CommercePilotBot/1.0' };
    }],
    async requestHandler({ $, request }) {
      items = extractChannelLinks($ as unknown as CheerioAPI, request.loadedUrl ?? request.url, input.channel, input.brand, limit);
    },
    async failedRequestHandler({ request }, error) { failure = new Error(`发现失败 ${request.url}: ${error.message}`); },
  }, new Configuration({ persistStorage: false }));
  await crawler.run();
  if (failure) throw failure;
  return { channel: input.channel, entryUrl: safeUrl.href, items: items ?? [], observedAt: new Date().toISOString(), parserVersion: 'channel-discovery-v1' };
}
