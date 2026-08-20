import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { CommerceRepository } from '../repository.js';
import type { ConnectionAdapter, SecretConnectionRecord } from '../types.js';
import { formBody, jsonRequest, string } from './http.js';

export const oauthAdapters = ['shopify', 'amazon_sp_api', 'ebay', 'walmart', 'google_merchant', 'youtube', 'meta', 'tiktok'] as const;
export type OAuthAdapter = (typeof oauthAdapters)[number];

function isOAuthAdapter(value: ConnectionAdapter): value is OAuthAdapter {
  return (oauthAdapters as readonly string[]).includes(value);
}

function stateHash(state: string): string {
  return createHash('sha256').update(state).digest('hex');
}

function configuredScopes(connection: SecretConnectionRecord, defaults: string[]): string[] {
  const value = connection.config.oauthScopes;
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
  if (typeof value === 'string' && value.trim()) return value.split(/[ ,]+/).filter(Boolean);
  return defaults;
}

function requireSecret(connection: SecretConnectionRecord, key: string): string {
  const value = connection.secrets[key];
  if (!value) throw new Error(`${connection.adapter} OAuth 缺少 ${key}`);
  return value;
}

function assertRedirectUri(raw: string): string {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('OAuth redirectUri 格式不正确'); }
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('OAuth 回调必须使用 HTTPS，本机开发除外');
  if (url.username || url.password || url.hash) throw new Error('OAuth 回调地址不得包含凭据或片段');
  return url.href;
}

function authorizeUrl(connection: SecretConnectionRecord, redirectUri: string, state: string): string {
  const clientId = connection.adapter === 'tiktok' ? requireSecret(connection, 'clientKey') : requireSecret(connection, 'clientId');
  if (connection.adapter === 'shopify') {
    const shop = string(connection.config.shop)?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!shop) throw new Error('Shopify OAuth 缺少 shop');
    const url = new URL(`https://${shop}/admin/oauth/authorize`);
    url.search = new URLSearchParams({ client_id: clientId, scope: configuredScopes(connection, ['read_products', 'read_inventory', 'read_orders']).join(','), redirect_uri: redirectUri, state }).toString();
    return url.href;
  }
  if (connection.adapter === 'amazon_sp_api') {
    const applicationId = string(connection.config.applicationId);
    if (!applicationId) throw new Error('Amazon OAuth 缺少 applicationId');
    const base = string(connection.config.sellerCentralBaseUrl) ?? 'https://sellercentral.amazon.com';
    const url = new URL('/apps/authorize/consent', base);
    url.searchParams.set('application_id', applicationId); url.searchParams.set('state', state);
    if (connection.config.oauthBeta === true) url.searchParams.set('version', 'beta');
    return url.href;
  }
  if (connection.adapter === 'ebay') {
    const ruName = string(connection.config.ruName);
    if (!ruName) throw new Error('eBay OAuth 缺少 ruName');
    const url = new URL(string(connection.config.authorizeUrl) ?? 'https://auth.ebay.com/oauth2/authorize');
    url.search = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: ruName, scope: configuredScopes(connection, [
      'https://api.ebay.com/oauth/api_scope/sell.inventory.readonly',
      'https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly',
    ]).join(' '), state }).toString();
    return url.href;
  }
  if (connection.adapter === 'walmart') {
    const endpoint = string(connection.config.authorizeUrl);
    if (!endpoint) throw new Error('Walmart App Store OAuth 需要在连接配置中提供 authorizeUrl');
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      responseType: 'code', clientId, redirectUri, nonce: randomBytes(18).toString('base64url'), state,
      clientType: string(connection.config.clientType) ?? 'seller',
    }).toString();
    return url.href;
  }
  if (connection.adapter === 'google_merchant' || connection.adapter === 'youtube') {
    const scopes = connection.adapter === 'google_merchant'
      ? ['https://www.googleapis.com/auth/content']
      : ['https://www.googleapis.com/auth/youtube.readonly'];
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: configuredScopes(connection, scopes).join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }).toString();
    return url.href;
  }
  if (connection.adapter === 'meta') {
    const version = string(connection.config.graphVersion) ?? 'v25.0';
    const url = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: configuredScopes(connection, ['pages_show_list', 'pages_read_engagement', 'read_insights', 'instagram_basic', 'instagram_manage_insights']).join(','), state }).toString();
    return url.href;
  }
  const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
  url.search = new URLSearchParams({ client_key: clientId, redirect_uri: redirectUri, response_type: 'code', scope: configuredScopes(connection, ['user.info.basic', 'video.list']).join(','), state }).toString();
  return url.href;
}

export function beginOAuth(repository: CommerceRepository, tenantId: string, connectionId: string, rawRedirectUri: string): { authorizationUrl: string; expiresAt: string } {
  const connection = repository.getConnectionWithSecrets(tenantId, connectionId);
  if (!connection) throw new Error('连接不存在');
  if (!isOAuthAdapter(connection.adapter)) throw new Error(`${connection.adapter} 使用凭据或外部服务授权，不支持内置 OAuth`);
  const redirectUri = assertRedirectUri(rawRedirectUri);
  const state = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  const authorizationUrl = authorizeUrl(connection, redirectUri, state);
  repository.createOAuthState({ tenantId, connectionId, adapter: connection.adapter, stateHash: stateHash(state), redirectUri, expiresAt });
  return { authorizationUrl, expiresAt };
}

function verifyShopifyHmac(query: Record<string, unknown>, clientSecret: string): void {
  const supplied = typeof query.hmac === 'string' ? query.hmac : '';
  const message = Object.entries(query)
    .filter(([key, value]) => key !== 'hmac' && key !== 'signature' && typeof value === 'string')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(',') : value}`)
    .join('&');
  const expected = createHmac('sha256', clientSecret).update(message).digest('hex');
  const expectedBytes = Buffer.from(expected); const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) throw new Error('Shopify OAuth HMAC 校验失败');
}

function tokenSecrets(payload: Record<string, unknown>, previousRefresh?: string): Record<string, string> {
  const accessToken = string(payload.access_token);
  if (!accessToken) throw new Error('OAuth 令牌接口未返回 access_token');
  const updates: Record<string, string> = { accessToken };
  const expires = Number(payload.expires_in);
  if (Number.isFinite(expires) && expires > 0) updates.accessTokenExpiresAt = new Date(Date.now() + Math.max(expires - 30, 30) * 1000).toISOString();
  const refreshToken = string(payload.refresh_token) ?? previousRefresh;
  if (refreshToken) updates.refreshToken = refreshToken;
  const scope = string(payload.scope); if (scope) updates.grantedScopes = scope;
  return updates;
}

async function exchangeCode(connection: SecretConnectionRecord, code: string, redirectUri: string, query: Record<string, unknown>): Promise<Record<string, string>> {
  const clientId = connection.adapter === 'tiktok' ? requireSecret(connection, 'clientKey') : requireSecret(connection, 'clientId');
  const clientSecret = requireSecret(connection, 'clientSecret');
  if (connection.adapter === 'shopify') {
    const shop = string(connection.config.shop)?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!shop) throw new Error('Shopify OAuth 缺少 shop');
    const payload = await jsonRequest(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ client_id: clientId, client_secret: clientSecret, code }),
    }, { label: 'Shopify OAuth' });
    return tokenSecrets(payload);
  }
  if (connection.adapter === 'amazon_sp_api') {
    const payload = await jsonRequest('https://api.amazon.com/auth/o2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret }),
    }, { label: 'Amazon LWA' });
    return tokenSecrets(payload);
  }
  if (connection.adapter === 'ebay') {
    const base = string(connection.config.oauthBaseUrl) ?? 'https://api.ebay.com';
    const payload = await jsonRequest(`${base.replace(/\/+$/, '')}/identity/v1/oauth2/token`, {
      method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ grant_type: 'authorization_code', code, redirect_uri: string(connection.config.ruName) ?? redirectUri }),
    }, { label: 'eBay OAuth' });
    return tokenSecrets(payload);
  }
  if (connection.adapter === 'walmart') {
    const base = string(connection.config.baseUrl) ?? 'https://marketplace.walmartapis.com';
    const partnerId = typeof query.sellerId === 'string' ? query.sellerId : string(connection.config.partnerId);
    if (!partnerId) throw new Error('Walmart OAuth 回调缺少 sellerId');
    const headers: Record<string, string> = {
      authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded', accept: 'application/json',
      'wm_partner.id': partnerId, 'wm_market': string(connection.config.market) ?? 'us',
      'wm_qos.correlation_id': randomBytes(16).toString('hex'), 'wm_svc.name': string(connection.config.serviceName) ?? 'CommercePilot',
    };
    if (string(connection.config.channelType)) headers['wm_consumer.channel.type'] = String(connection.config.channelType);
    const payload = await jsonRequest(`${base.replace(/\/+$/, '')}/v3/token`, {
      method: 'POST', headers,
      body: formBody({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    }, { label: 'Walmart OAuth' });
    return tokenSecrets(payload);
  }
  if (connection.adapter === 'google_merchant' || connection.adapter === 'youtube') {
    const payload = await jsonRequest('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ grant_type: 'authorization_code', code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri }),
    }, { label: 'Google OAuth' });
    return tokenSecrets(payload);
  }
  if (connection.adapter === 'meta') {
    const version = string(connection.config.graphVersion) ?? 'v25.0';
    const url = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    url.search = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code }).toString();
    return tokenSecrets(await jsonRequest(url.href, {}, { label: 'Meta OAuth' }));
  }
  const payload = await jsonRequest('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: formBody({ client_key: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
  }, { label: 'TikTok OAuth' });
  return tokenSecrets(payload);
}

export async function completeOAuth(repository: CommerceRepository, adapter: ConnectionAdapter, query: Record<string, unknown>): Promise<{ tenantId: string; connectionId: string }> {
  if (!isOAuthAdapter(adapter)) throw new Error('不支持的 OAuth 适配器');
  const state = typeof query.state === 'string' ? query.state : '';
  if (!state) throw new Error('OAuth 回调缺少 state');
  const claimed = repository.claimOAuthState(adapter, stateHash(state));
  if (!claimed) throw new Error('OAuth state 无效、已使用或已过期');
  const connection = repository.getConnectionWithSecrets(claimed.tenantId, claimed.connectionId);
  if (!connection) throw new Error('OAuth 连接不存在');
  const providerError = typeof query.error_description === 'string' ? query.error_description : typeof query.error === 'string' ? query.error : undefined;
  if (providerError) throw new Error(`平台拒绝授权：${providerError}`);
  if (adapter === 'shopify') {
    verifyShopifyHmac(query, requireSecret(connection, 'clientSecret'));
    const expectedShop = string(connection.config.shop)?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (query.shop && query.shop !== expectedShop) throw new Error('Shopify OAuth 店铺与连接配置不匹配');
  }
  const code = typeof query.code === 'string' ? query.code : typeof query.spapi_oauth_code === 'string' ? query.spapi_oauth_code : '';
  if (!code) throw new Error('OAuth 回调缺少授权码');
  const secrets = await exchangeCode(connection, code, claimed.redirectUri, query);
  const configUpdates: Record<string, unknown> = {};
  if (typeof query.selling_partner_id === 'string') configUpdates.sellerId = query.selling_partner_id;
  if (typeof query.sellerId === 'string') configUpdates.partnerId = query.sellerId;
  repository.updateConnection(claimed.tenantId, claimed.connectionId, { secrets, config: configUpdates });
  repository.audit(claimed.tenantId, 'oauth.completed', 'connection', claimed.connectionId, { adapter, secretKeys: Object.keys(secrets) });
  return { tenantId: claimed.tenantId, connectionId: claimed.connectionId };
}
