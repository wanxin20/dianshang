import { collectPublicProductWithBrowser } from '../src/collectors/browser-page.js';
import { resolveCollectorEngine } from '../src/collectors/engine.js';
import { collectPublicProduct } from '../src/collectors/public-page.js';
import { collectorEngines, platformIds } from '../src/types.js';
import type { CollectorEngine, Ownership, PlatformId } from '../src/types.js';

const RESULT_PREFIX = 'COMMERCEPILOT_RESULT:';

async function readInput(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

try {
  const input = JSON.parse(await readInput()) as {
    url?: string;
    ownership?: Ownership;
    platform?: PlatformId;
    rateLimitPerMinute?: number;
    accessMode?: string;
    engine?: CollectorEngine;
  };
  if (!input.url || !input.ownership) throw new Error('url 和 ownership 为必填项');
  if (input.platform && !platformIds.includes(input.platform)) throw new Error(`不支持的平台类型: ${input.platform}`);
  if (input.engine && !collectorEngines.includes(input.engine)) throw new Error(`不支持的采集引擎: ${input.engine}`);
  const engine = resolveCollectorEngine(input.platform, input.accessMode, input.engine);
  const snapshot = engine === 'crawlee-playwright'
    ? await collectPublicProductWithBrowser({
      url: input.url,
      ownership: input.ownership,
      platform: input.platform,
      rateLimitPerMinute: input.rateLimitPerMinute,
      accessMode: input.accessMode,
      engine,
    })
    : await collectPublicProduct({
      url: input.url,
      ownership: input.ownership,
      platform: input.platform,
      rateLimitPerMinute: input.rateLimitPerMinute,
    });
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify({ ok: true, snapshot })}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(`${RESULT_PREFIX}${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
