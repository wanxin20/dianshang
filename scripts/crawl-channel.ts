import { collectPublicProductWithBrowser, collectPublicProductsWithBrowser, discoverPublicChannelWithBrowser } from '../src/collectors/browser-page.js';
import { discoverPublicChannel } from '../src/collectors/channel-discovery.js';
import { resolveCollectorEngine } from '../src/collectors/engine.js';
import { collectPublicProduct } from '../src/collectors/public-page.js';
import { acquisitionChannels, collectorEngines, platformIds } from '../src/types.js';
import type { AcquisitionChannel, CollectorEngine, Ownership, PlatformId } from '../src/types.js';

const RESULT_PREFIX = 'COMMERCEPILOT_RESULT:';
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));

try {
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
    mode?: 'discover' | 'collect' | 'collect_many';
    channel?: AcquisitionChannel;
    entryUrl?: string;
    url?: string;
    urls?: string[];
    ownership?: Ownership;
    platform?: PlatformId;
    brand?: string;
    limit?: number;
    rateLimitPerMinute?: number;
    accessMode?: string;
    engine?: CollectorEngine;
  };
  if (!input.channel || !acquisitionChannels.includes(input.channel)) throw new Error('channel 必须是十个已配置渠道之一');
  const engine = resolveCollectorEngine(input.channel, input.accessMode, input.engine);
  if (input.engine && !collectorEngines.includes(input.engine)) throw new Error(`不支持的采集引擎: ${input.engine}`);
  const useBrowser = engine === 'crawlee-playwright';
  const shared = {
    channel: input.channel,
    brand: input.brand,
    limit: input.limit,
    rateLimitPerMinute: input.rateLimitPerMinute,
    accessMode: input.accessMode,
    engine,
  };
  const result = input.mode === 'collect_many'
    ? { results: await (useBrowser ? collectPublicProductsWithBrowser : collectPublicProductsHttp)({
      urls: input.urls || [],
      ownership: input.ownership || 'competitor',
      platform: input.platform && platformIds.includes(input.platform) ? input.platform : input.channel,
      ...shared,
    }) }
    : input.mode === 'collect'
      ? await (useBrowser ? collectPublicProductWithBrowser : collectPublicProduct)({
        url: input.url || '',
        ownership: input.ownership || 'competitor',
        platform: input.platform && platformIds.includes(input.platform) ? input.platform : input.channel,
        rateLimitPerMinute: input.rateLimitPerMinute,
        ...(useBrowser ? { accessMode: input.accessMode, engine, channel: input.channel } : {}),
      })
      : await (useBrowser ? discoverPublicChannelWithBrowser : discoverPublicChannel)({
        channel: input.channel,
        entryUrl: input.entryUrl || '',
        brand: input.brand,
        limit: input.limit,
        rateLimitPerMinute: input.rateLimitPerMinute,
        ...(useBrowser ? { accessMode: input.accessMode, engine } : {}),
      });
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify({ ok: true, result })}\n`);
} catch (error) {
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) })}\n`);
  process.exitCode = 1;
}

async function collectPublicProductsHttp(input: {
  urls: string[];
  ownership: Ownership;
  platform?: PlatformId;
  rateLimitPerMinute?: number;
}) {
  const results = [];
  for (const url of input.urls) {
    try {
      results.push({ url, snapshot: await collectPublicProduct({ url, ownership: input.ownership, platform: input.platform, rateLimitPerMinute: input.rateLimitPerMinute }) });
    } catch (error) {
      results.push({ url, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
