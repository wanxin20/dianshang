import type { AcquisitionChannel, CollectorEngine, RobotsPolicy } from '../types.js';

export const BROWSER_CHANNELS = new Set<AcquisitionChannel>([
  'amazon', 'facebook', 'ebay', 'instagram', 'aliexpress', 'google',
]);

export function resolveCollectorEngine(
  channel: string | undefined,
  accessMode = 'operator_controlled',
  explicit?: string | null,
): CollectorEngine {
  if (explicit === 'crawlee-playwright' || explicit === 'crawlee-cheerio') return explicit;
  if (accessMode === 'operator_controlled' && channel && BROWSER_CHANNELS.has(channel as AcquisitionChannel)) {
    return 'crawlee-playwright';
  }
  return 'crawlee-cheerio';
}

export function resolveRobotsPolicy(engine: CollectorEngine, accessMode = 'operator_controlled'): RobotsPolicy {
  return engine === 'crawlee-playwright' && accessMode === 'operator_controlled' ? 'operator_recorded' : 'fail_closed';
}
