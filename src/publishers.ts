import { randomUUID } from 'node:crypto';
import { safeFetch } from './security.js';
import type { PublishJobView } from './repository.js';
import type { PublishResult, SecretConnectionRecord } from './types.js';

function stringConfig(config: Record<string, unknown>, key: string): string | undefined {
  const value = config[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

async function responsePayload(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!response.ok) throw new Error(`发布服务返回 ${response.status}: ${body.slice(0, 1000)}`);
  if (!body) return {};
  try { return JSON.parse(body) as unknown; } catch { return { text: body.slice(0, 2000) }; }
}

function valueAt(value: unknown, key: string): unknown {
  return value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

function resultId(payload: unknown, fallback: string): string {
  const first = Array.isArray(payload) ? payload[0] : payload;
  const candidates = [
    valueAt(first, 'id'),
    valueAt(first, 'externalId'),
    valueAt(first, 'group'),
    valueAt(valueAt(first, 'post'), 'id'),
    valueAt(Array.isArray(valueAt(first, 'posts')) ? (valueAt(first, 'posts') as unknown[])[0] : undefined, 'id'),
  ];
  return String(candidates.find((value) => typeof value === 'string' || typeof value === 'number') ?? fallback);
}

async function uploadPostizMedia(apiBase: string, apiKey: string, mediaUrl: string): Promise<{ id: string }> {
  const mediaResponse = await safeFetch(mediaUrl, {
    signal: AbortSignal.timeout(45_000),
    headers: { 'user-agent': process.env.COLLECTOR_USER_AGENT || 'CommercePilotBot/0.1' },
  });
  if (!mediaResponse.ok) throw new Error(`媒体下载失败 ${mediaResponse.status}`);
  const length = Number(mediaResponse.headers.get('content-length') ?? 0);
  if (length > 25 * 1024 * 1024) throw new Error('媒体文件超过 25MB 限制');
  const bytes = await mediaResponse.arrayBuffer();
  if (bytes.byteLength > 25 * 1024 * 1024) throw new Error('媒体文件超过 25MB 限制');
  const type = mediaResponse.headers.get('content-type')?.split(';')[0] || 'application/octet-stream';
  if (!type.startsWith('image/') && !type.startsWith('video/')) throw new Error('媒体 URL 不是图片或视频');
  const pathname = new URL(mediaUrl).pathname;
  const filename = pathname.split('/').pop() || `media-${randomUUID()}`;
  const form = new FormData();
  form.append('file', new File([bytes], filename, { type }));
  const response = await safeFetch(`${apiBase}/upload`, {
    method: 'POST',
    headers: { authorization: apiKey },
    body: form,
    signal: AbortSignal.timeout(60_000),
  }, { integration: true });
  const payload = await responsePayload(response);
  const first = Array.isArray(payload) ? payload[0] : payload;
  const id = valueAt(first, 'id') ?? valueAt(valueAt(first, 'file'), 'id');
  if (!id) throw new Error('Postiz 上传接口未返回媒体 ID');
  return { id: String(id) };
}

async function publishWithPostiz(job: PublishJobView, connection: SecretConnectionRecord): Promise<PublishResult> {
  const baseUrl = stringConfig(connection.config, 'baseUrl');
  const integrationId = stringConfig(connection.config, 'integrationId');
  const apiKey = connection.secrets.apiKey;
  if (!baseUrl || !integrationId || !apiKey) throw new Error('Postiz 连接缺少 baseUrl、integrationId 或 apiKey');
  const prefix = stringConfig(connection.config, 'apiPrefix') ?? 'api/public/v1';
  const apiBase = `${baseUrl.replace(/\/+$/, '')}/${prefix.replace(/^\/+|\/+$/g, '')}`;
  const media = [] as Array<{ id: string }>;
  for (const url of job.mediaUrls) media.push(await uploadPostizMedia(apiBase, apiKey, url));
  const settings = connection.config.settings && typeof connection.config.settings === 'object'
    ? connection.config.settings as Record<string, unknown>
    : {};
  const group = randomUUID();
  const response = await safeFetch(`${apiBase}/posts`, {
    method: 'POST',
    headers: { authorization: apiKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      type: job.mode,
      date: job.scheduledAt,
      shortLink: Boolean(connection.config.shortLink ?? false),
      tags: Array.isArray(connection.config.tags) ? connection.config.tags : [],
      posts: [{
        integration: { id: integrationId },
        value: [{ content: job.content, image: media }],
        group,
        settings,
      }],
    }),
    signal: AbortSignal.timeout(60_000),
  }, { integration: true });
  const payload = await responsePayload(response);
  return {
    externalId: resultId(payload, group),
    releaseUrl: typeof valueAt(payload, 'url') === 'string' ? String(valueAt(payload, 'url')) : undefined,
    raw: payload,
  };
}

async function publishWithWebhook(job: PublishJobView, connection: SecretConnectionRecord): Promise<PublishResult> {
  const url = stringConfig(connection.config, 'url');
  if (!url) throw new Error('Webhook 连接缺少 url');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (connection.secrets.apiKey) headers.authorization = `Bearer ${connection.secrets.apiKey}`;
  if (connection.secrets.webhookSecret) headers['x-commercepilot-secret'] = connection.secrets.webhookSecret;
  const response = await safeFetch(url, {
    method: 'POST', headers,
    body: JSON.stringify({
      event: 'commercepilot.publish',
      jobId: job.id,
      tenantId: job.tenantId,
      platform: job.platform,
      content: job.content,
      mediaUrls: job.mediaUrls,
      mode: job.mode,
      scheduledAt: job.scheduledAt,
    }),
    signal: AbortSignal.timeout(45_000),
  }, { integration: true });
  const payload = await responsePayload(response);
  return {
    externalId: resultId(payload, `webhook_${job.id}`),
    releaseUrl: typeof valueAt(payload, 'url') === 'string' ? String(valueAt(payload, 'url')) : undefined,
    raw: payload,
  };
}

export async function publishJob(job: PublishJobView, connection?: SecretConnectionRecord): Promise<PublishResult> {
  if (job.dryRun || connection?.adapter === 'mock') {
    return { externalId: `dryrun_${job.id}`, releaseUrl: undefined, raw: { dryRun: true } };
  }
  if (!connection) throw new Error('发布任务尚未绑定已授权连接');
  if (connection.status !== 'ready') throw new Error('发布连接尚未完成授权');
  if (connection.platform !== job.platform) throw new Error('发布连接与目标平台不匹配');
  if (connection.adapter === 'postiz') return publishWithPostiz(job, connection);
  if (connection.adapter === 'webhook') return publishWithWebhook(job, connection);
  throw new Error(`不支持的发布适配器: ${connection.adapter}`);
}
