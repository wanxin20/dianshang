import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

function encryptionKey(): Buffer {
  const configured = process.env.APP_ENCRYPTION_KEY;
  if (!configured && process.env.NODE_ENV === 'production') {
    throw new Error('APP_ENCRYPTION_KEY is required in production');
  }
  return createHash('sha256').update(configured || 'commercepilot-local-development-key').digest();
}

export function encryptJson(value: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString('base64url')).join('.');
}

export function decryptJson<T>(payload: string): T {
  const parts = payload.split('.');
  if (parts.length !== 3) throw new Error('Invalid encrypted payload');
  const [ivEncoded, tagEncoded, dataEncoded] = parts as [string, string, string];
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivEncoded, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagEncoded, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataEncoded, 'base64url')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

export function apiKeyMatches(candidate: string | undefined): boolean {
  const configured = process.env.ADMIN_API_KEY;
  if (!configured && process.env.NODE_ENV !== 'production') return true;
  if (!configured || !candidate) return false;
  const expected = Buffer.from(configured);
  const actual = Buffer.from(candidate);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function isPrivateAddress(address: string): boolean {
  if (address === '::1' || address === '::' || address.startsWith('fc') || address.startsWith('fd') || address.startsWith('fe80:')) return true;
  if (address.startsWith('::ffff:')) return isPrivateAddress(address.slice(7));
  if (isIP(address) !== 4) return false;
  const octets = address.split('.').map(Number);
  const [a = 0, b = 0] = octets;
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function validateUrl(rawUrl: string, allowHttp: boolean, allowPrivate: boolean): Promise<URL> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error('URL 格式不正确'); }
  const allowedProtocols = allowHttp ? ['http:', 'https:'] : ['https:'];
  if (!allowedProtocols.includes(url.protocol)) throw new Error('仅允许 HTTPS 商品地址');
  if (url.username || url.password) throw new Error('URL 不得包含用户名或密码');
  if (!allowPrivate) {
    let records;
    try {
      records = await lookup(url.hostname, { all: true, verbatim: true });
    } catch {
      throw new Error('目标域名无法解析');
    }
    if (!records.length || records.some((record) => isPrivateAddress(record.address))) {
      throw new Error('禁止访问本机或内网地址');
    }
  }
  return url;
}

export async function assertSafeTargetUrl(rawUrl: string): Promise<URL> {
  return validateUrl(
    rawUrl,
    process.env.ALLOW_HTTP_TARGETS === 'true',
    process.env.ALLOW_PRIVATE_TARGETS === 'true',
  );
}

export async function assertSafeIntegrationUrl(rawUrl: string): Promise<URL> {
  return validateUrl(
    rawUrl,
    process.env.NODE_ENV !== 'production',
    process.env.ALLOW_PRIVATE_INTEGRATIONS === 'true',
  );
}

export async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  options: { integration?: boolean; maxRedirects?: number } = {},
): Promise<Response> {
  const validate = options.integration ? assertSafeIntegrationUrl : assertSafeTargetUrl;
  let url = await validate(rawUrl);
  const maxRedirects = options.maxRedirects ?? 5;
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const response = await fetch(url, { ...init, redirect: 'manual' });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    if (redirect === maxRedirects) throw new Error('重定向次数过多');
    url = await validate(new URL(location, url).href);
  }
  throw new Error('无法完成安全请求');
}
