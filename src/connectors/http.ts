import { safeFetch } from '../security.js';

export function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function string(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number') return String(value);
  return undefined;
}

export function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function path(value: unknown, dottedPath: string): unknown {
  return dottedPath.split('.').filter(Boolean).reduce<unknown>((current, key) => object(current)[key], value);
}

export async function jsonRequest(
  url: string,
  init: RequestInit = {},
  options: { integration?: boolean; label?: string } = {},
): Promise<Record<string, unknown>> {
  const response = await safeFetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(60_000),
  }, { integration: options.integration ?? true });
  const body = await response.text();
  let payload: unknown = {};
  if (body) {
    try { payload = JSON.parse(body); } catch { payload = { text: body.slice(0, 4000) }; }
  }
  if (!response.ok) {
    const retry = response.headers.get('retry-after');
    throw new Error(`${options.label ?? '平台 API'} 返回 ${response.status}${retry ? `，Retry-After ${retry}` : ''}: ${body.slice(0, 1200)}`);
  }
  return object(payload);
}

export function formBody(values: Record<string, string | undefined>): URLSearchParams {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== '') body.set(key, value);
  return body;
}

export function isoOrNow(value: unknown): string {
  const candidate = string(value);
  return candidate && !Number.isNaN(Date.parse(candidate)) ? new Date(candidate).toISOString() : new Date().toISOString();
}
