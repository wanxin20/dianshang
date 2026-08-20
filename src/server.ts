import 'dotenv/config';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { z, ZodError } from 'zod';
import { parseChatwootWebhook, sendChatwootReply } from './chatwoot.js';
import { connectorDefinition, connectorDefinitions } from './connectors/catalog.js';
import { beginOAuth, completeOAuth, oauthAdapters } from './connectors/oauth.js';
import { CommerceDb } from './db.js';
import { platforms } from './platforms.js';
import { CommerceRepository } from './repository.js';
import { apiKeyMatches } from './security.js';
import { answerSupport } from './support.js';
import { connectionAdapters, platformIds, syncResources } from './types.js';
import { JobWorker } from './workers.js';

const platformSchema = z.enum(platformIds);
const ownershipSchema = z.enum(['own', 'competitor']);
const tenantQuery = z.object({ tenantId: z.string().min(1).default('demo') });
const optionalDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)), '日期必须为 ISO 8601 格式');

const metricSchema = z.object({
  name: z.string().min(1).max(100),
  value: z.number().finite(),
  unit: z.string().max(40).optional(),
  source: z.enum(['official_api', 'public_page', 'import', 'estimated']).default('import'),
  confidence: z.number().min(0).max(1).default(1),
  observedAt: optionalDate.default(() => new Date().toISOString()),
});

const productImportSchema = z.object({
  tenantId: z.string().min(1).default('demo'),
  platform: platformSchema,
  externalId: z.string().max(300).optional(),
  url: z.string().url(),
  ownership: ownershipSchema,
  title: z.string().min(1).max(1000),
  brand: z.string().max(300).optional(),
  description: z.string().max(50_000).optional(),
  currency: z.string().max(10).optional(),
  price: z.number().finite().nonnegative().optional(),
  availability: z.string().max(100).optional(),
  imageUrl: z.string().url().optional(),
  raw: z.record(z.string(), z.unknown()).default({}),
  metrics: z.array(metricSchema).max(200).default([]),
  observedAt: optionalDate.default(() => new Date().toISOString()),
});

export interface AppOptions {
  databaseFile?: string;
  startWorker?: boolean;
  serveStatic?: boolean;
}

export async function createApp(options: AppOptions = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const dataDir = resolve(process.env.DATA_DIR || './data');
  const db = new CommerceDb(options.databaseFile ?? resolve(dataDir, 'commercepilot.db'));
  db.seedDemo();
  const repository = new CommerceRepository(db);
  const worker = new JobWorker(repository);

  app.decorate('commerce', { repository, worker });
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || request.url.startsWith('/api/health')) return;
    const candidate = Array.isArray(request.headers['x-api-key'])
      ? request.headers['x-api-key'][0]
      : request.headers['x-api-key'];
    if (!apiKeyMatches(candidate)) return reply.code(401).send({ error: 'API key 无效' });
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({ error: '请求参数不正确', details: error.issues });
    }
    const normalized = error instanceof Error ? error : new Error(String(error));
    const status = 'statusCode' in normalized && typeof normalized.statusCode === 'number' ? normalized.statusCode : 500;
    if (status >= 500) app.log.error(normalized);
    return reply.code(status).send({ error: normalized.message });
  });

  app.get('/api/health', async () => ({ ok: true, service: 'commercepilot', time: new Date().toISOString() }));
  app.get('/api/platforms', async () => ({ platforms }));
  app.get('/api/connectors', async () => ({ connectors: connectorDefinitions }));
  app.get('/api/tenants', async () => ({ tenants: repository.listTenants() }));
  app.post('/api/tenants', async (request, reply) => {
    const body = z.object({ name: z.string().min(1).max(200) }).parse(request.body);
    return reply.code(201).send({ tenant: repository.createTenant(body.name) });
  });
  app.get('/api/dashboard', async (request) => {
    const { tenantId } = tenantQuery.parse(request.query);
    return { dashboard: repository.getDashboard(tenantId) };
  });

  app.get('/api/products', async (request) => {
    const query = tenantQuery.extend({
      ownership: ownershipSchema.optional(),
      platform: platformSchema.optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }).parse(request.query);
    return { products: repository.listProducts(query.tenantId, query) };
  });
  app.post('/api/products/import', async (request, reply) => {
    const body = productImportSchema.parse(request.body);
    return reply.code(201).send({ product: repository.upsertProduct(body.tenantId, body) });
  });

  app.get('/api/collection-jobs', async (request) => {
    const query = tenantQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query);
    return { jobs: repository.listCollectionJobs(query.tenantId, query.limit) };
  });
  app.post('/api/collection-jobs', async (request, reply) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), platform: platformSchema, url: z.string().url(),
      ownership: ownershipSchema, scheduledAt: optionalDate.optional(),
      intervalMinutes: z.number().int().min(5).max(525_600).optional(),
      maxAttempts: z.number().int().min(1).max(10).default(3),
      runNow: z.boolean().default(true),
    }).parse(request.body);
    const job = repository.createCollectionJob(body);
    if (body.runNow && Date.parse(job.scheduledAt) <= Date.now()) void worker.runCollection(job.id);
    return reply.code(201).send({ job });
  });
  app.post('/api/collection-jobs/:id/run', async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const { tenantId } = tenantQuery.parse(request.query);
    const existing = repository.getCollectionJob(tenantId, id);
    if (!existing) throw Object.assign(new Error('采集任务不存在'), { statusCode: 404 });
    await worker.runCollection(id);
    return { job: repository.getCollectionJob(tenantId, id) };
  });

  app.get('/api/connections', async (request) => {
    const { tenantId } = tenantQuery.parse(request.query);
    return { connections: repository.listConnections(tenantId) };
  });
  app.post('/api/connections', async (request, reply) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), platform: platformSchema,
      adapter: z.enum(connectionAdapters), displayName: z.string().min(1).max(200),
      config: z.record(z.string(), z.unknown()).default({}),
      secrets: z.record(z.string(), z.string()).default({}),
    }).parse(request.body);
    const definition = connectorDefinition(body.adapter);
    if (!definition.platforms.includes('*') && !definition.platforms.includes(body.platform)) {
      return reply.code(400).send({ error: `${definition.name} 不支持 ${body.platform} 平台` });
    }
    return reply.code(201).send({ connection: repository.createConnection(body) });
  });
  app.patch('/api/connections/:id', async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), displayName: z.string().min(1).max(200).optional(),
      config: z.record(z.string(), z.unknown()).optional(),
      secrets: z.record(z.string(), z.string()).optional(),
    }).parse(request.body);
    return { connection: repository.updateConnection(body.tenantId, id, body) };
  });
  app.post('/api/connections/:id/oauth/start', async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const body = z.object({ tenantId: z.string().min(1).default('demo'), redirectUri: z.string().url() }).parse(request.body);
    return { oauth: beginOAuth(repository, body.tenantId, id, body.redirectUri) };
  });

  app.get('/oauth/callback/:adapter', async (request, reply) => {
    try {
      const { adapter } = z.object({ adapter: z.enum(oauthAdapters) }).parse(request.params);
      const query = z.record(z.string(), z.union([z.string(), z.array(z.string())])).parse(request.query);
      const result = await completeOAuth(repository, adapter, query);
      return reply.redirect(`/?oauth=success&connectionId=${encodeURIComponent(result.connectionId)}#connections`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OAuth 授权失败';
      return reply.redirect(`/?oauth=error&message=${encodeURIComponent(message.slice(0, 300))}#connections`);
    }
  });

  app.get('/api/sync-jobs', async (request) => {
    const query = tenantQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query);
    return { jobs: repository.listSyncJobs(query.tenantId, query.limit) };
  });
  app.post('/api/sync-jobs', async (request, reply) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), connectionId: z.string().min(1),
      resources: z.array(z.enum(syncResources)).min(1).max(syncResources.length),
      scheduledAt: optionalDate.optional(), intervalMinutes: z.number().int().min(5).max(525_600).optional(),
      maxAttempts: z.number().int().min(1).max(10).default(3), runNow: z.boolean().default(true),
    }).parse(request.body);
    const connection = repository.getConnection(body.tenantId, body.connectionId);
    if (!connection) return reply.code(404).send({ error: '同步连接不存在' });
    const supported = new Set(connectorDefinition(connection.adapter).resources);
    const unsupported = body.resources.filter((resource) => !supported.has(resource));
    if (unsupported.length) return reply.code(400).send({ error: `连接不支持资源：${unsupported.join(', ')}` });
    const job = repository.createSyncJob(body);
    if (body.runNow && Date.parse(job.scheduledAt) <= Date.now()) await worker.runSync(job.id);
    return reply.code(201).send({ job: repository.getSyncJob(body.tenantId, job.id) });
  });
  app.post('/api/sync-jobs/:id/run', async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const { tenantId } = tenantQuery.parse(request.query);
    const existing = repository.getSyncJob(tenantId, id);
    if (!existing) throw Object.assign(new Error('同步任务不存在'), { statusCode: 404 });
    await worker.runSync(id);
    return { job: repository.getSyncJob(tenantId, id) };
  });
  app.get('/api/platform-records', async (request) => {
    const query = tenantQuery.extend({
      resourceType: z.enum(syncResources).optional(), connectionId: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(500).default(100),
    }).parse(request.query);
    return { records: repository.listPlatformRecords(query.tenantId, query) };
  });

  app.get('/api/publish-jobs', async (request) => {
    const query = tenantQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query);
    return { jobs: repository.listPublishJobs(query.tenantId, query.limit) };
  });
  app.post('/api/publish-jobs', async (request, reply) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), platform: platformSchema,
      connectionId: z.string().min(1).optional(), content: z.string().min(1).max(50_000),
      mediaUrls: z.array(z.string().url()).max(20).default([]), mode: z.enum(['now', 'schedule', 'draft']).default('now'),
      scheduledAt: optionalDate.default(() => new Date().toISOString()), dryRun: z.boolean().default(true),
      maxAttempts: z.number().int().min(1).max(10).default(3), runNow: z.boolean().default(true),
    }).parse(request.body);
    const job = repository.createPublishJob(body.tenantId, body, body.maxAttempts);
    if (body.runNow && job.status === 'pending' && Date.parse(job.scheduledAt) <= Date.now()) void worker.runPublish(job.id);
    return reply.code(201).send({ job });
  });
  app.post('/api/publish-jobs/:id/run', async (request) => {
    const { id } = z.object({ id: z.string().min(1) }).parse(request.params);
    const { tenantId } = tenantQuery.parse(request.query);
    const existing = repository.getPublishJob(tenantId, id);
    if (!existing) throw Object.assign(new Error('发布任务不存在'), { statusCode: 404 });
    await worker.runPublish(id);
    return { job: repository.getPublishJob(tenantId, id) };
  });

  app.get('/api/knowledge', async (request) => {
    const { tenantId } = tenantQuery.parse(request.query);
    return { documents: repository.listKnowledgeDocuments(tenantId) };
  });
  app.post('/api/knowledge', async (request, reply) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), title: z.string().min(1).max(300),
      content: z.string().min(1).max(100_000), tags: z.array(z.string().max(50)).max(50).default([]),
    }).parse(request.body);
    return reply.code(201).send({ document: repository.createKnowledgeDocument(body) });
  });
  app.post('/api/support/answer', async (request) => {
    const body = z.object({
      tenantId: z.string().min(1).default('demo'), question: z.string().min(1).max(10_000),
      channel: z.string().min(1).max(50).default('web'), externalConversationId: z.string().max(300).optional(),
      contactName: z.string().max(200).optional(),
    }).parse(request.body);
    const answer = await answerSupport(repository, body.tenantId, body.question);
    const conversationId = repository.recordSupportInteraction({ ...body, answer });
    return { answer, conversationId };
  });
  app.get('/api/conversations', async (request) => {
    const query = tenantQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query);
    return { conversations: repository.listConversations(query.tenantId, query.limit) };
  });
  app.get('/api/audit', async (request) => {
    const query = tenantQuery.extend({ limit: z.coerce.number().int().min(1).max(500).default(100) }).parse(request.query);
    return { logs: repository.listAuditLogs(query.tenantId, query.limit) };
  });

  app.post('/webhooks/chatwoot', async (request, reply) => {
    const secret = process.env.CHATWOOT_WEBHOOK_SECRET;
    const supplied = request.headers['x-commercepilot-secret'];
    if (secret && supplied !== secret) return reply.code(401).send({ error: 'Webhook secret 无效' });
    if (!secret && process.env.NODE_ENV === 'production') return reply.code(503).send({ error: '生产环境必须配置 CHATWOOT_WEBHOOK_SECRET' });
    const incoming = parseChatwootWebhook(request.body);
    if (!incoming) return reply.code(202).send({ ignored: true });
    const tenantId = process.env.CHATWOOT_TENANT_ID || 'demo';
    const answer = await answerSupport(repository, tenantId, incoming.content);
    const conversationId = repository.recordSupportInteraction({
      tenantId, channel: 'chatwoot', externalConversationId: incoming.conversationId,
      contactName: incoming.contactName, question: incoming.content, answer,
    });
    await sendChatwootReply(incoming, answer.text);
    return { ok: true, conversationId, handoff: answer.handoff };
  });

  const publicDir = resolve('public');
  if (options.serveStatic !== false && existsSync(publicDir)) {
    await app.register(fastifyStatic, { root: publicDir, prefix: '/' });
    await app.register(fastifyStatic, {
      root: resolve('node_modules/@tabler/core/dist'), prefix: '/vendor/tabler/', decorateReply: false,
    });
    await app.register(fastifyStatic, {
      root: resolve('node_modules/@tabler/icons-webfont/dist'), prefix: '/vendor/tabler-icons/', decorateReply: false,
    });
    for (const path of ['/overview', '/products', '/competitors', '/analysis', '/automation', '/sync', '/support', '/connections', '/tasks', '/skills', '/audit']) {
      app.get(path, async (_request, reply) => reply.sendFile('index.html'));
    }
  }

  if (options.startWorker !== false) worker.start();
  app.addHook('onClose', async () => { worker.stop(); db.close(); });
  return app;
}

async function main(): Promise<void> {
  const app = await createApp();
  const port = Number(process.env.PORT || 3210);
  const host = process.env.HOST || '127.0.0.1';
  await app.listen({ port, host });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
