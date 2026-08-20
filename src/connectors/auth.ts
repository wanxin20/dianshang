import { randomUUID } from 'node:crypto';
import type { SecretConnectionRecord } from '../types.js';
import { formBody, jsonRequest, string } from './http.js';

export interface AccessTokenResult {
  accessToken: string;
  updates: Record<string, string>;
}

function validStoredToken(connection: SecretConnectionRecord): string | undefined {
  const token = connection.secrets.accessToken;
  if (!token) return undefined;
  const expiresAt = connection.secrets.accessTokenExpiresAt;
  if (!expiresAt || Date.parse(expiresAt) > Date.now() + 60_000) return token;
  return undefined;
}

function tokenResult(payload: Record<string, unknown>, previousRefresh?: string): AccessTokenResult {
  const accessToken = string(payload.access_token);
  if (!accessToken) throw new Error('令牌接口未返回 access_token');
  const expiresIn = Number(payload.expires_in ?? 3600);
  const updates: Record<string, string> = {
    accessToken,
    accessTokenExpiresAt: new Date(Date.now() + Math.max(expiresIn - 30, 30) * 1000).toISOString(),
  };
  const refreshToken = string(payload.refresh_token) ?? previousRefresh;
  if (refreshToken) updates.refreshToken = refreshToken;
  return { accessToken, updates };
}

export async function accessTokenFor(connection: SecretConnectionRecord): Promise<AccessTokenResult> {
  const stored = validStoredToken(connection);
  if (stored) return { accessToken: stored, updates: {} };
  const secrets = connection.secrets;
  const config = connection.config;

  if (connection.adapter === 'shopify') {
    const shop = string(config.shop)?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (!shop) throw new Error('Shopify 连接缺少 shop');
    if (!secrets.clientId || !secrets.clientSecret) throw new Error('Shopify access token 已过期且没有 client credentials');
    const payload = await jsonRequest(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: formBody({ grant_type: 'client_credentials', client_id: secrets.clientId, client_secret: secrets.clientSecret }),
    }, { label: 'Shopify OAuth' });
    return tokenResult(payload);
  }

  if (connection.adapter === 'amazon_sp_api') {
    if (!secrets.refreshToken || !secrets.clientId || !secrets.clientSecret) throw new Error('Amazon SP-API 缺少 LWA refresh token/client credentials');
    const payload = await jsonRequest('https://api.amazon.com/auth/o2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: secrets.clientId, client_secret: secrets.clientSecret }),
    }, { label: 'Amazon LWA' });
    return tokenResult(payload, secrets.refreshToken);
  }

  if (connection.adapter === 'ebay') {
    if (!secrets.clientId || !secrets.clientSecret) throw new Error('eBay 连接缺少 clientId/clientSecret');
    const base = string(config.oauthBaseUrl) ?? 'https://api.ebay.com';
    const scope = string(config.oauthScope) ?? (secrets.refreshToken
      ? 'https://api.ebay.com/oauth/api_scope/sell.inventory.readonly https://api.ebay.com/oauth/api_scope/sell.fulfillment.readonly'
      : 'https://api.ebay.com/oauth/api_scope');
    const payload = await jsonRequest(`${base.replace(/\/+$/, '')}/identity/v1/oauth2/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${secrets.clientId}:${secrets.clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: formBody(secrets.refreshToken
        ? { grant_type: 'refresh_token', refresh_token: secrets.refreshToken, scope }
        : { grant_type: 'client_credentials', scope }),
    }, { label: 'eBay OAuth' });
    return tokenResult(payload, secrets.refreshToken);
  }

  if (connection.adapter === 'walmart') {
    if (!secrets.clientId || !secrets.clientSecret) throw new Error('Walmart 连接缺少 clientId/clientSecret');
    const base = string(config.baseUrl) ?? 'https://marketplace.walmartapis.com';
    const payload = await jsonRequest(`${base.replace(/\/+$/, '')}/v3/token`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${secrets.clientId}:${secrets.clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded', accept: 'application/json',
        'wm_market': string(config.market) ?? 'us',
        'wm_qos.correlation_id': randomUUID(),
        'wm_svc.name': string(config.serviceName) ?? 'CommercePilot',
        ...(secrets.refreshToken && string(config.partnerId) ? { 'wm_partner.id': String(config.partnerId) } : {}),
        ...(string(config.channelType) ? { 'wm_consumer.channel.type': String(config.channelType) } : {}),
      },
      body: formBody({ grant_type: secrets.refreshToken ? 'refresh_token' : 'client_credentials', refresh_token: secrets.refreshToken }),
    }, { label: 'Walmart OAuth' });
    return tokenResult(payload, secrets.refreshToken);
  }

  if (connection.adapter === 'google_merchant' || connection.adapter === 'youtube') {
    if (!secrets.refreshToken || !secrets.clientId || !secrets.clientSecret) {
      if (secrets.accessToken) return { accessToken: secrets.accessToken, updates: {} };
      throw new Error('Google 连接缺少 OAuth refresh token/client credentials');
    }
    const payload = await jsonRequest('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ grant_type: 'refresh_token', refresh_token: secrets.refreshToken, client_id: secrets.clientId, client_secret: secrets.clientSecret }),
    }, { label: 'Google OAuth' });
    return tokenResult(payload, secrets.refreshToken);
  }

  if (connection.adapter === 'tiktok' && secrets.refreshToken && secrets.clientKey && secrets.clientSecret) {
    const payload = await jsonRequest('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ client_key: secrets.clientKey, client_secret: secrets.clientSecret, grant_type: 'refresh_token', refresh_token: secrets.refreshToken }),
    }, { label: 'TikTok OAuth' });
    return tokenResult(payload, secrets.refreshToken);
  }

  if (secrets.accessToken) return { accessToken: secrets.accessToken, updates: {} };
  throw new Error(`${connection.adapter} 连接缺少有效 access token`);
}
