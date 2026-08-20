import { randomUUID } from 'node:crypto';
import type { CommerceDb, DbRow } from './db.js';
import { decryptJson, encryptJson } from './security.js';
import type {
  ConnectionAdapter,
  ConnectionRecord,
  JobStatus,
  Ownership,
  PlatformId,
  ProductSnapshot,
  PlatformRecordInput,
  PublishPayload,
  SecretConnectionRecord,
  SyncResource,
  SupportAnswer,
} from './types.js';

function json<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function number(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0);
}

function connectionIsReady(
  adapter: ConnectionAdapter,
  config: Record<string, unknown>,
  secrets: Record<string, string>,
): boolean {
  const readyByAdapter: Record<ConnectionAdapter, boolean> = {
    mock: true,
    postiz: Boolean(config.baseUrl && config.integrationId && secrets.apiKey),
    webhook: Boolean(config.url),
    shopify: Boolean(config.shop && (secrets.accessToken || (secrets.clientId && secrets.clientSecret))),
    amazon_sp_api: Boolean(config.sellerId && config.marketplaceId && (secrets.accessToken || (secrets.refreshToken && secrets.clientId && secrets.clientSecret))),
    ebay: config.mode === 'browse'
      ? Boolean(secrets.accessToken || (secrets.clientId && secrets.clientSecret))
      : Boolean(secrets.accessToken || (secrets.refreshToken && secrets.clientId && secrets.clientSecret)),
    walmart: Boolean(secrets.accessToken || (secrets.clientId && secrets.clientSecret)),
    aliexpress: Boolean(config.baseUrl && secrets.appKey && secrets.appSecret && secrets.accessToken),
    google_merchant: Boolean(config.accountId && (secrets.accessToken || (secrets.refreshToken && secrets.clientId && secrets.clientSecret))),
    youtube: Boolean(config.channelId && (secrets.accessToken || secrets.apiKey)),
    meta: Boolean((config.pageId || config.instagramUserId) && secrets.accessToken),
    tiktok: Boolean(secrets.accessToken),
  };
  return readyByAdapter[adapter];
}

export interface ProductView extends ProductSnapshot {
  id: string;
  tenantId: string;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionJobView {
  id: string;
  tenantId: string;
  platform: PlatformId;
  url: string;
  ownership: Ownership;
  status: JobStatus;
  scheduledAt: string;
  intervalMinutes?: number;
  attempts: number;
  maxAttempts: number;
  resultProductId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PublishJobView extends PublishPayload {
  id: string;
  tenantId: string;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  externalId?: string;
  releaseUrl?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SyncJobView {
  id: string;
  tenantId: string;
  connectionId: string;
  platform: PlatformId;
  resources: SyncResource[];
  cursor: Record<string, unknown>;
  counts: Record<string, number>;
  status: JobStatus;
  scheduledAt: string;
  intervalMinutes?: number;
  attempts: number;
  maxAttempts: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformRecordView extends PlatformRecordInput {
  id: string;
  tenantId: string;
  connectionId: string;
  platform: PlatformId;
  observedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthStateView {
  id: string;
  tenantId: string;
  connectionId: string;
  adapter: ConnectionAdapter;
  redirectUri: string;
  expiresAt: string;
}

export interface KnowledgeDocument {
  id: string;
  tenantId: string;
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export class CommerceRepository {
  constructor(readonly db: CommerceDb) {}

  listTenants(): DbRow[] {
    return this.db.all('SELECT id, name, created_at AS createdAt FROM tenants ORDER BY created_at DESC');
  }

  createTenant(name: string): DbRow {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.run('INSERT INTO tenants(id, name, created_at) VALUES (?, ?, ?)', id, name, now);
    return { id, name, createdAt: now };
  }

  tenantExists(tenantId: string): boolean {
    return Boolean(this.db.get('SELECT id FROM tenants WHERE id = ?', tenantId));
  }

  private requireTenant(tenantId: string): void {
    if (!this.tenantExists(tenantId)) throw new Error('租户不存在');
  }

  upsertProduct(tenantId: string, snapshot: ProductSnapshot): ProductView {
    this.requireTenant(tenantId);
    const existing = this.db.get<{ id: string }>(
      'SELECT id FROM products WHERE tenant_id = ? AND platform = ? AND url = ?',
      tenantId, snapshot.platform, snapshot.url,
    );
    const id = existing?.id ?? randomUUID();
    const now = new Date().toISOString();
    this.db.transaction(() => {
      this.db.run(`
        INSERT INTO products(
          id, tenant_id, platform, external_id, url, ownership, title, brand,
          description, currency, price, availability, image_url, raw_json,
          observed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(tenant_id, platform, url) DO UPDATE SET
          external_id = excluded.external_id,
          ownership = excluded.ownership,
          title = excluded.title,
          brand = excluded.brand,
          description = excluded.description,
          currency = excluded.currency,
          price = excluded.price,
          availability = excluded.availability,
          image_url = excluded.image_url,
          raw_json = excluded.raw_json,
          observed_at = excluded.observed_at,
          updated_at = excluded.updated_at
      `,
      id, tenantId, snapshot.platform, snapshot.externalId ?? null, snapshot.url,
      snapshot.ownership, snapshot.title, snapshot.brand ?? null,
      snapshot.description ?? null, snapshot.currency ?? null, snapshot.price ?? null,
      snapshot.availability ?? null, snapshot.imageUrl ?? null, JSON.stringify(snapshot.raw),
      snapshot.observedAt, now, now);
      for (const metric of snapshot.metrics) {
        this.db.run(`
          INSERT INTO metric_observations(product_id, name, value, unit, source, confidence, observed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `, id, metric.name, metric.value, metric.unit ?? null, metric.source, metric.confidence, metric.observedAt);
      }
      this.audit(tenantId, existing ? 'product.updated' : 'product.created', 'product', id, {
        platform: snapshot.platform,
        ownership: snapshot.ownership,
      });
    });
    return this.getProduct(tenantId, id) as ProductView;
  }

  getProduct(tenantId: string, id: string): ProductView | undefined {
    const row = this.db.get('SELECT * FROM products WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.productFromRow(row) : undefined;
  }

  listProducts(tenantId: string, options: { ownership?: Ownership; platform?: PlatformId; limit?: number } = {}): ProductView[] {
    const filters = ['tenant_id = ?'];
    const params: Array<string | number> = [tenantId];
    if (options.ownership) { filters.push('ownership = ?'); params.push(options.ownership); }
    if (options.platform) { filters.push('platform = ?'); params.push(options.platform); }
    params.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    const rows = this.db.all(`SELECT * FROM products WHERE ${filters.join(' AND ')} ORDER BY observed_at DESC LIMIT ?`, ...params);
    return rows.map((row) => this.productFromRow(row));
  }

  private productFromRow(row: DbRow): ProductView {
    const productId = text(row.id);
    const metrics = this.db.all(`
      SELECT name, value, unit, source, confidence, observed_at
      FROM (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY name ORDER BY observed_at DESC, id DESC) AS rank
        FROM metric_observations WHERE product_id = ?
      ) WHERE rank = 1 ORDER BY name
    `, productId).map((metric) => ({
      name: text(metric.name),
      value: number(metric.value),
      unit: metric.unit === null ? undefined : text(metric.unit),
      source: text(metric.source) as ProductSnapshot['metrics'][number]['source'],
      confidence: number(metric.confidence),
      observedAt: text(metric.observed_at),
    }));
    return {
      id: productId,
      tenantId: text(row.tenant_id),
      platform: text(row.platform) as PlatformId,
      externalId: row.external_id === null ? undefined : text(row.external_id),
      url: text(row.url),
      ownership: text(row.ownership) as Ownership,
      title: text(row.title),
      brand: row.brand === null ? undefined : text(row.brand),
      description: row.description === null ? undefined : text(row.description),
      currency: row.currency === null ? undefined : text(row.currency),
      price: row.price === null ? undefined : number(row.price),
      availability: row.availability === null ? undefined : text(row.availability),
      imageUrl: row.image_url === null ? undefined : text(row.image_url),
      raw: json<Record<string, unknown>>(row.raw_json, {}),
      metrics,
      observedAt: text(row.observed_at),
      createdAt: text(row.created_at),
      updatedAt: text(row.updated_at),
    };
  }

  createCollectionJob(input: {
    tenantId: string;
    platform: PlatformId;
    url: string;
    ownership: Ownership;
    scheduledAt?: string;
    intervalMinutes?: number;
    maxAttempts?: number;
  }): CollectionJobView {
    this.requireTenant(input.tenantId);
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.run(`
      INSERT INTO collection_jobs(
        id, tenant_id, platform, url, ownership, status, scheduled_at,
        interval_minutes, max_attempts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
    `, id, input.tenantId, input.platform, input.url, input.ownership,
    input.scheduledAt ?? now, input.intervalMinutes ?? null, input.maxAttempts ?? 3, now, now);
    this.audit(input.tenantId, 'collection.queued', 'collection_job', id, { url: input.url });
    return this.getCollectionJob(input.tenantId, id) as CollectionJobView;
  }

  getCollectionJob(tenantId: string, id: string): CollectionJobView | undefined {
    const row = this.db.get('SELECT * FROM collection_jobs WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.collectionJobFromRow(row) : undefined;
  }

  listCollectionJobs(tenantId: string, limit = 100): CollectionJobView[] {
    return this.db.all(
      'SELECT * FROM collection_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
      tenantId, Math.min(Math.max(limit, 1), 500),
    ).map((row) => this.collectionJobFromRow(row));
  }

  claimDueCollectionJob(id?: string): CollectionJobView | undefined {
    const row = id
      ? this.db.get("SELECT * FROM collection_jobs WHERE id = ? AND status IN ('pending', 'failed')", id)
      : this.db.get("SELECT * FROM collection_jobs WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1", new Date().toISOString());
    if (!row) return undefined;
    const result = this.db.run(
      "UPDATE collection_jobs SET status = 'running', attempts = attempts + 1, error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')",
      new Date().toISOString(), text(row.id),
    );
    return result.changes ? this.collectionJobFromRow(this.db.get('SELECT * FROM collection_jobs WHERE id = ?', text(row.id)) as DbRow) : undefined;
  }

  completeCollectionJob(job: CollectionJobView, productId: string): void {
    const now = new Date();
    if (job.intervalMinutes) {
      const next = new Date(now.getTime() + job.intervalMinutes * 60_000).toISOString();
      this.db.run("UPDATE collection_jobs SET status = 'pending', scheduled_at = ?, attempts = 0, result_product_id = ?, error = NULL, updated_at = ? WHERE id = ?", next, productId, now.toISOString(), job.id);
    } else {
      this.db.run("UPDATE collection_jobs SET status = 'completed', result_product_id = ?, error = NULL, updated_at = ? WHERE id = ?", productId, now.toISOString(), job.id);
    }
    this.audit(job.tenantId, 'collection.completed', 'collection_job', job.id, { productId });
  }

  failCollectionJob(job: CollectionJobView, error: string): void {
    const terminal = job.attempts >= job.maxAttempts;
    const retryAt = new Date(Date.now() + Math.min(2 ** job.attempts, 30) * 60_000).toISOString();
    this.db.run('UPDATE collection_jobs SET status = ?, scheduled_at = ?, error = ?, updated_at = ? WHERE id = ?',
      terminal ? 'failed' : 'pending', retryAt, error.slice(0, 2000), new Date().toISOString(), job.id);
    this.audit(job.tenantId, terminal ? 'collection.failed' : 'collection.retrying', 'collection_job', job.id, { error });
  }

  private collectionJobFromRow(row: DbRow): CollectionJobView {
    return {
      id: text(row.id), tenantId: text(row.tenant_id), platform: text(row.platform) as PlatformId,
      url: text(row.url), ownership: text(row.ownership) as Ownership, status: text(row.status) as JobStatus,
      scheduledAt: text(row.scheduled_at), intervalMinutes: row.interval_minutes === null ? undefined : number(row.interval_minutes),
      attempts: number(row.attempts), maxAttempts: number(row.max_attempts),
      resultProductId: row.result_product_id === null ? undefined : text(row.result_product_id),
      error: row.error === null ? undefined : text(row.error),
      createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    };
  }

  createConnection(input: {
    tenantId: string;
    platform: PlatformId;
    adapter: ConnectionAdapter;
    displayName: string;
    config?: Record<string, unknown>;
    secrets?: Record<string, string>;
  }): ConnectionRecord {
    this.requireTenant(input.tenantId);
    const id = randomUUID();
    const now = new Date().toISOString();
    const config = input.config ?? {};
    const secrets = input.secrets ?? {};
    const ready = connectionIsReady(input.adapter, config, secrets);
    this.db.run(`
      INSERT INTO connections(id, tenant_id, platform, adapter, display_name, status, config_json, secrets_enc, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, input.tenantId, input.platform, input.adapter, input.displayName,
    ready ? 'ready' : 'needs_auth', JSON.stringify(config), encryptJson(secrets), now, now);
    this.audit(input.tenantId, 'connection.created', 'connection', id, { platform: input.platform, adapter: input.adapter, ready });
    return this.getConnection(input.tenantId, id) as ConnectionRecord;
  }

  listConnections(tenantId: string): ConnectionRecord[] {
    return this.db.all('SELECT * FROM connections WHERE tenant_id = ? ORDER BY created_at DESC', tenantId)
      .map((row) => this.connectionFromRow(row));
  }

  getConnection(tenantId: string, id: string): ConnectionRecord | undefined {
    const row = this.db.get('SELECT * FROM connections WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.connectionFromRow(row) : undefined;
  }

  getConnectionWithSecrets(tenantId: string, id: string): SecretConnectionRecord | undefined {
    const row = this.db.get('SELECT * FROM connections WHERE tenant_id = ? AND id = ?', tenantId, id);
    if (!row) return undefined;
    const base = this.connectionFromRow(row);
    return { ...base, secrets: row.secrets_enc ? decryptJson<Record<string, string>>(text(row.secrets_enc)) : {} };
  }

  private connectionFromRow(row: DbRow): ConnectionRecord {
    return {
      id: text(row.id), tenantId: text(row.tenant_id), platform: text(row.platform) as PlatformId,
      adapter: text(row.adapter) as ConnectionAdapter, displayName: text(row.display_name),
      status: text(row.status) as ConnectionRecord['status'], config: json<Record<string, unknown>>(row.config_json, {}),
      createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    };
  }

  updateConnectionSecrets(tenantId: string, id: string, updates: Record<string, string>): void {
    const connection = this.getConnectionWithSecrets(tenantId, id);
    if (!connection) throw new Error('连接不存在');
    const secrets = { ...connection.secrets, ...updates };
    this.db.run("UPDATE connections SET secrets_enc = ?, status = 'ready', updated_at = ? WHERE tenant_id = ? AND id = ?",
      encryptJson(secrets), new Date().toISOString(), tenantId, id);
    this.audit(tenantId, 'connection.credentials_refreshed', 'connection', id, { keys: Object.keys(updates) });
  }

  updateConnection(tenantId: string, id: string, input: {
    displayName?: string;
    config?: Record<string, unknown>;
    secrets?: Record<string, string>;
  }): ConnectionRecord {
    const connection = this.getConnectionWithSecrets(tenantId, id);
    if (!connection) throw new Error('连接不存在');
    const config = input.config ? { ...connection.config, ...input.config } : connection.config;
    const secrets = input.secrets ? { ...connection.secrets, ...input.secrets } : connection.secrets;
    const ready = connectionIsReady(connection.adapter, config, secrets);
    this.db.run(`UPDATE connections SET display_name = ?, config_json = ?, secrets_enc = ?,
      status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?`,
    input.displayName ?? connection.displayName, JSON.stringify(config), encryptJson(secrets),
    ready ? 'ready' : 'needs_auth', new Date().toISOString(), tenantId, id);
    this.audit(tenantId, 'connection.updated', 'connection', id, {
      configKeys: Object.keys(input.config ?? {}), secretKeys: Object.keys(input.secrets ?? {}), ready,
    });
    return this.getConnection(tenantId, id) as ConnectionRecord;
  }

  updateConnectionStatus(tenantId: string, id: string, status: ConnectionRecord['status'], detail: unknown = {}): void {
    const result = this.db.run('UPDATE connections SET status = ?, updated_at = ? WHERE tenant_id = ? AND id = ?',
      status, new Date().toISOString(), tenantId, id);
    if (!result.changes) throw new Error('连接不存在');
    this.audit(tenantId, 'connection.status_changed', 'connection', id, { status, detail });
  }

  createOAuthState(input: {
    tenantId: string;
    connectionId: string;
    adapter: ConnectionAdapter;
    stateHash: string;
    redirectUri: string;
    expiresAt: string;
  }): void {
    const connection = this.getConnection(input.tenantId, input.connectionId);
    if (!connection || connection.adapter !== input.adapter) throw new Error('OAuth 连接不存在或适配器不匹配');
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO oauth_states(id, tenant_id, connection_id, adapter, state_hash, redirect_uri, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, randomUUID(), input.tenantId, input.connectionId, input.adapter,
    input.stateHash, input.redirectUri, input.expiresAt, now);
    this.db.run('DELETE FROM oauth_states WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)',
      now, new Date(Date.now() - 86_400_000).toISOString());
    this.audit(input.tenantId, 'oauth.started', 'connection', input.connectionId, { adapter: input.adapter });
  }

  claimOAuthState(adapter: ConnectionAdapter, stateHash: string): OAuthStateView | undefined {
    return this.db.transaction(() => {
      const row = this.db.get(`SELECT * FROM oauth_states WHERE adapter = ? AND state_hash = ?
        AND used_at IS NULL AND expires_at > ?`, adapter, stateHash, new Date().toISOString());
      if (!row) return undefined;
      const usedAt = new Date().toISOString();
      const result = this.db.run('UPDATE oauth_states SET used_at = ? WHERE id = ? AND used_at IS NULL', usedAt, text(row.id));
      if (!result.changes) return undefined;
      return {
        id: text(row.id), tenantId: text(row.tenant_id), connectionId: text(row.connection_id),
        adapter: text(row.adapter) as ConnectionAdapter, redirectUri: text(row.redirect_uri), expiresAt: text(row.expires_at),
      };
    });
  }

  createSyncJob(input: {
    tenantId: string;
    connectionId: string;
    resources: SyncResource[];
    scheduledAt?: string;
    intervalMinutes?: number;
    maxAttempts?: number;
  }): SyncJobView {
    this.requireTenant(input.tenantId);
    const connection = this.getConnection(input.tenantId, input.connectionId);
    if (!connection) throw new Error('同步连接不存在');
    if (connection.status !== 'ready') throw new Error('同步连接尚未完成授权');
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO sync_jobs(
      id, tenant_id, connection_id, platform, resources_json, status, scheduled_at,
      interval_minutes, max_attempts, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    id, input.tenantId, input.connectionId, connection.platform, JSON.stringify(input.resources),
    input.scheduledAt ?? now, input.intervalMinutes ?? null, input.maxAttempts ?? 3, now, now);
    this.audit(input.tenantId, 'sync.queued', 'sync_job', id, { connectionId: input.connectionId, resources: input.resources });
    return this.getSyncJob(input.tenantId, id) as SyncJobView;
  }

  getSyncJob(tenantId: string, id: string): SyncJobView | undefined {
    const row = this.db.get('SELECT * FROM sync_jobs WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.syncJobFromRow(row) : undefined;
  }

  listSyncJobs(tenantId: string, limit = 100): SyncJobView[] {
    return this.db.all('SELECT * FROM sync_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
      tenantId, Math.min(Math.max(limit, 1), 500)).map((row) => this.syncJobFromRow(row));
  }

  claimDueSyncJob(id?: string): SyncJobView | undefined {
    const row = id
      ? this.db.get("SELECT * FROM sync_jobs WHERE id = ? AND status IN ('pending', 'failed')", id)
      : this.db.get("SELECT * FROM sync_jobs WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1", new Date().toISOString());
    if (!row) return undefined;
    const result = this.db.run(
      "UPDATE sync_jobs SET status = 'running', attempts = attempts + 1, error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')",
      new Date().toISOString(), text(row.id),
    );
    return result.changes ? this.syncJobFromRow(this.db.get('SELECT * FROM sync_jobs WHERE id = ?', text(row.id)) as DbRow) : undefined;
  }

  completeSyncJob(job: SyncJobView, input: { cursor?: Record<string, unknown>; counts: Record<string, number> }): void {
    const now = new Date();
    const nextStatus = job.intervalMinutes ? 'pending' : 'completed';
    const nextAt = job.intervalMinutes
      ? new Date(now.getTime() + job.intervalMinutes * 60_000).toISOString()
      : job.scheduledAt;
    this.db.run(`UPDATE sync_jobs SET status = ?, scheduled_at = ?, attempts = ?, cursor_json = ?,
      counts_json = ?, error = NULL, updated_at = ? WHERE id = ?`,
    nextStatus, nextAt, job.intervalMinutes ? 0 : job.attempts,
    JSON.stringify(input.cursor ?? {}), JSON.stringify(input.counts), now.toISOString(), job.id);
    this.audit(job.tenantId, 'sync.completed', 'sync_job', job.id, input.counts);
  }

  failSyncJob(job: SyncJobView, error: string): void {
    const terminal = job.attempts >= job.maxAttempts;
    const retryAt = new Date(Date.now() + Math.min(2 ** job.attempts, 30) * 60_000).toISOString();
    this.db.run('UPDATE sync_jobs SET status = ?, scheduled_at = ?, error = ?, updated_at = ? WHERE id = ?',
      terminal ? 'failed' : 'pending', retryAt, error.slice(0, 2000), new Date().toISOString(), job.id);
    this.audit(job.tenantId, terminal ? 'sync.failed' : 'sync.retrying', 'sync_job', job.id, { error });
  }

  private syncJobFromRow(row: DbRow): SyncJobView {
    return {
      id: text(row.id), tenantId: text(row.tenant_id), connectionId: text(row.connection_id),
      platform: text(row.platform) as PlatformId, resources: json<SyncResource[]>(row.resources_json, []),
      cursor: json<Record<string, unknown>>(row.cursor_json, {}), counts: json<Record<string, number>>(row.counts_json, {}),
      status: text(row.status) as JobStatus, scheduledAt: text(row.scheduled_at),
      intervalMinutes: row.interval_minutes === null ? undefined : number(row.interval_minutes),
      attempts: number(row.attempts), maxAttempts: number(row.max_attempts),
      error: row.error === null ? undefined : text(row.error), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    };
  }

  upsertPlatformRecord(tenantId: string, connectionId: string, platform: PlatformId, record: PlatformRecordInput): PlatformRecordView {
    this.requireTenant(tenantId);
    const existing = this.db.get<{ id: string }>(`SELECT id FROM platform_records
      WHERE tenant_id = ? AND connection_id = ? AND resource_type = ? AND external_id = ?`,
    tenantId, connectionId, record.resourceType, record.externalId);
    const id = existing?.id ?? randomUUID();
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO platform_records(
      id, tenant_id, connection_id, platform, resource_type, external_id, occurred_at,
      summary_json, raw_json, observed_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, connection_id, resource_type, external_id) DO UPDATE SET
      occurred_at = excluded.occurred_at, summary_json = excluded.summary_json,
      raw_json = excluded.raw_json, observed_at = excluded.observed_at, updated_at = excluded.updated_at`,
    id, tenantId, connectionId, platform, record.resourceType, record.externalId,
    record.occurredAt ?? null, JSON.stringify(record.summary), JSON.stringify(record.raw), now, now, now);
    return this.getPlatformRecord(tenantId, id) as PlatformRecordView;
  }

  getPlatformRecord(tenantId: string, id: string): PlatformRecordView | undefined {
    const row = this.db.get('SELECT * FROM platform_records WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.platformRecordFromRow(row) : undefined;
  }

  listPlatformRecords(tenantId: string, options: { resourceType?: SyncResource; connectionId?: string; limit?: number } = {}): PlatformRecordView[] {
    const filters = ['tenant_id = ?'];
    const params: Array<string | number> = [tenantId];
    if (options.resourceType) { filters.push('resource_type = ?'); params.push(options.resourceType); }
    if (options.connectionId) { filters.push('connection_id = ?'); params.push(options.connectionId); }
    params.push(Math.min(Math.max(options.limit ?? 100, 1), 500));
    return this.db.all(`SELECT * FROM platform_records WHERE ${filters.join(' AND ')}
      ORDER BY COALESCE(occurred_at, observed_at) DESC LIMIT ?`, ...params).map((row) => this.platformRecordFromRow(row));
  }

  private platformRecordFromRow(row: DbRow): PlatformRecordView {
    return {
      id: text(row.id), tenantId: text(row.tenant_id), connectionId: text(row.connection_id),
      platform: text(row.platform) as PlatformId, resourceType: text(row.resource_type) as SyncResource,
      externalId: text(row.external_id), occurredAt: row.occurred_at === null ? undefined : text(row.occurred_at),
      summary: json<Record<string, unknown>>(row.summary_json, {}), raw: json<Record<string, unknown>>(row.raw_json, {}),
      observedAt: text(row.observed_at), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    };
  }

  createPublishJob(tenantId: string, payload: PublishPayload, maxAttempts = 3): PublishJobView {
    this.requireTenant(tenantId);
    const id = randomUUID();
    const now = new Date().toISOString();
    const status: JobStatus = payload.connectionId || payload.dryRun ? 'pending' : 'needs_auth';
    this.db.run(`
      INSERT INTO publish_jobs(
        id, tenant_id, platform, connection_id, content, media_json, mode, dry_run,
        scheduled_at, status, max_attempts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, id, tenantId, payload.platform, payload.connectionId ?? null, payload.content,
    JSON.stringify(payload.mediaUrls), payload.mode, payload.dryRun ? 1 : 0,
    payload.scheduledAt, status, maxAttempts, now, now);
    this.audit(tenantId, 'publish.queued', 'publish_job', id, { platform: payload.platform, dryRun: payload.dryRun });
    return this.getPublishJob(tenantId, id) as PublishJobView;
  }

  getPublishJob(tenantId: string, id: string): PublishJobView | undefined {
    const row = this.db.get('SELECT * FROM publish_jobs WHERE tenant_id = ? AND id = ?', tenantId, id);
    return row ? this.publishJobFromRow(row) : undefined;
  }

  listPublishJobs(tenantId: string, limit = 100): PublishJobView[] {
    return this.db.all('SELECT * FROM publish_jobs WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?', tenantId, Math.min(Math.max(limit, 1), 500))
      .map((row) => this.publishJobFromRow(row));
  }

  claimDuePublishJob(id?: string): PublishJobView | undefined {
    const row = id
      ? this.db.get("SELECT * FROM publish_jobs WHERE id = ? AND status IN ('pending', 'failed')", id)
      : this.db.get("SELECT * FROM publish_jobs WHERE status = 'pending' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 1", new Date().toISOString());
    if (!row) return undefined;
    const result = this.db.run(
      "UPDATE publish_jobs SET status = 'running', attempts = attempts + 1, error = NULL, updated_at = ? WHERE id = ? AND status IN ('pending', 'failed')",
      new Date().toISOString(), text(row.id),
    );
    return result.changes ? this.publishJobFromRow(this.db.get('SELECT * FROM publish_jobs WHERE id = ?', text(row.id)) as DbRow) : undefined;
  }

  completePublishJob(job: PublishJobView, result: { externalId: string; releaseUrl?: string }): void {
    this.db.run("UPDATE publish_jobs SET status = 'completed', external_id = ?, release_url = ?, error = NULL, updated_at = ? WHERE id = ?",
      result.externalId, result.releaseUrl ?? null, new Date().toISOString(), job.id);
    this.audit(job.tenantId, 'publish.completed', 'publish_job', job.id, result);
  }

  failPublishJob(job: PublishJobView, error: string): void {
    const terminal = job.attempts >= job.maxAttempts;
    const retryAt = new Date(Date.now() + Math.min(2 ** job.attempts, 30) * 60_000).toISOString();
    this.db.run('UPDATE publish_jobs SET status = ?, scheduled_at = ?, error = ?, updated_at = ? WHERE id = ?',
      terminal ? 'failed' : 'pending', retryAt, error.slice(0, 2000), new Date().toISOString(), job.id);
    this.audit(job.tenantId, terminal ? 'publish.failed' : 'publish.retrying', 'publish_job', job.id, { error });
  }

  private publishJobFromRow(row: DbRow): PublishJobView {
    return {
      id: text(row.id), tenantId: text(row.tenant_id), platform: text(row.platform) as PlatformId,
      connectionId: row.connection_id === null ? undefined : text(row.connection_id), content: text(row.content),
      mediaUrls: json<string[]>(row.media_json, []), mode: text(row.mode) as PublishPayload['mode'],
      dryRun: number(row.dry_run) === 1, scheduledAt: text(row.scheduled_at), status: text(row.status) as JobStatus,
      attempts: number(row.attempts), maxAttempts: number(row.max_attempts),
      externalId: row.external_id === null ? undefined : text(row.external_id),
      releaseUrl: row.release_url === null ? undefined : text(row.release_url),
      error: row.error === null ? undefined : text(row.error), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    };
  }

  createKnowledgeDocument(input: { tenantId: string; title: string; content: string; tags?: string[] }): KnowledgeDocument {
    this.requireTenant(input.tenantId);
    const id = randomUUID();
    const now = new Date().toISOString();
    this.db.run(`INSERT INTO knowledge_documents(id, tenant_id, title, content, tags_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, id, input.tenantId, input.title, input.content, JSON.stringify(input.tags ?? []), now, now);
    this.audit(input.tenantId, 'knowledge.created', 'knowledge_document', id, { title: input.title });
    return { id, tenantId: input.tenantId, title: input.title, content: input.content, tags: input.tags ?? [], createdAt: now, updatedAt: now };
  }

  listKnowledgeDocuments(tenantId: string): KnowledgeDocument[] {
    return this.db.all('SELECT * FROM knowledge_documents WHERE tenant_id = ? ORDER BY updated_at DESC', tenantId).map((row) => ({
      id: text(row.id), tenantId: text(row.tenant_id), title: text(row.title), content: text(row.content),
      tags: json<string[]>(row.tags_json, []), createdAt: text(row.created_at), updatedAt: text(row.updated_at),
    }));
  }

  recordSupportInteraction(input: {
    tenantId: string;
    channel: string;
    externalConversationId?: string;
    contactName?: string;
    question: string;
    answer: SupportAnswer;
  }): string {
    this.requireTenant(input.tenantId);
    const now = new Date().toISOString();
    const existing = input.externalConversationId ? this.db.get<{ id: string }>(
      'SELECT id FROM conversations WHERE tenant_id = ? AND channel = ? AND external_id = ?',
      input.tenantId, input.channel, input.externalConversationId,
    ) : undefined;
    const conversationId = existing?.id ?? randomUUID();
    this.db.transaction(() => {
      if (!existing) {
        this.db.run(`INSERT INTO conversations(id, tenant_id, channel, external_id, contact_name, status, handoff, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`, conversationId, input.tenantId, input.channel,
        input.externalConversationId ?? null, input.contactName ?? '访客', input.answer.handoff ? 1 : 0, now, now);
      } else {
        this.db.run('UPDATE conversations SET handoff = ?, updated_at = ? WHERE id = ?', input.answer.handoff ? 1 : 0, now, conversationId);
      }
      this.db.run('INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)', randomUUID(), conversationId, 'customer', input.question, now);
      this.db.run('INSERT INTO messages(id, conversation_id, role, content, provider, confidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        randomUUID(), conversationId, 'assistant', input.answer.text, input.answer.provider, input.answer.confidence, now);
      this.audit(input.tenantId, 'support.answered', 'conversation', conversationId, { handoff: input.answer.handoff, provider: input.answer.provider });
    });
    return conversationId;
  }

  listConversations(tenantId: string, limit = 100): DbRow[] {
    return this.db.all(`
      SELECT c.id, c.channel, c.external_id AS externalId, c.contact_name AS contactName,
        c.status, c.handoff, c.created_at AS createdAt, c.updated_at AS updatedAt,
        (SELECT content FROM messages WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1) AS lastMessage
      FROM conversations c WHERE c.tenant_id = ? ORDER BY c.updated_at DESC LIMIT ?
    `, tenantId, Math.min(Math.max(limit, 1), 500));
  }

  getDashboard(tenantId: string): DbRow {
    this.requireTenant(tenantId);
    const scalar = (sql: string): number => number(this.db.get<{ value: number }>(sql, tenantId)?.value);
    const latestMetric = (name: string): number => number(this.db.get<{ value: number }>(`
      WITH ranked AS (
        SELECT mo.value, ROW_NUMBER() OVER (PARTITION BY mo.product_id ORDER BY mo.observed_at DESC, mo.id DESC) AS rank
        FROM metric_observations mo JOIN products p ON p.id = mo.product_id
        WHERE p.tenant_id = ? AND mo.name = ?
      ) SELECT COALESCE(SUM(value), 0) AS value FROM ranked WHERE rank = 1
    `, tenantId, name)?.value);
    const orderRecords30d = number(this.db.get<{ value: number }>(`SELECT COUNT(*) AS value FROM platform_records
      WHERE tenant_id = ? AND resource_type = 'orders'
      AND COALESCE(occurred_at, observed_at) >= datetime('now', '-30 days')`, tenantId)?.value);
    const revenueByCurrency30d = this.db.all<{ currency: string | null; value: number }>(`SELECT
      COALESCE(json_extract(summary_json, '$.currency'), 'UNKNOWN') AS currency,
      COALESCE(SUM(CAST(json_extract(summary_json, '$.total') AS REAL)), 0) AS value
      FROM platform_records WHERE tenant_id = ? AND resource_type = 'orders'
      AND COALESCE(occurred_at, observed_at) >= datetime('now', '-30 days')
      GROUP BY COALESCE(json_extract(summary_json, '$.currency'), 'UNKNOWN')`, tenantId)
      .filter((row) => number(row.value) !== 0)
      .map((row) => ({ currency: text(row.currency), value: number(row.value) }));
    return {
      products: scalar('SELECT COUNT(*) AS value FROM products WHERE tenant_id = ?'),
      ownProducts: scalar("SELECT COUNT(*) AS value FROM products WHERE tenant_id = ? AND ownership = 'own'"),
      competitorProducts: scalar("SELECT COUNT(*) AS value FROM products WHERE tenant_id = ? AND ownership = 'competitor'"),
      activeCollectionJobs: scalar("SELECT COUNT(*) AS value FROM collection_jobs WHERE tenant_id = ? AND status IN ('pending', 'running')"),
      activePublishJobs: scalar("SELECT COUNT(*) AS value FROM publish_jobs WHERE tenant_id = ? AND status IN ('pending', 'running', 'needs_auth')"),
      activeSyncJobs: scalar("SELECT COUNT(*) AS value FROM sync_jobs WHERE tenant_id = ? AND status IN ('pending', 'running')"),
      openConversations: scalar("SELECT COUNT(*) AS value FROM conversations WHERE tenant_id = ? AND status = 'open'"),
      connectionsReady: scalar("SELECT COUNT(*) AS value FROM connections WHERE tenant_id = ? AND status = 'ready'"),
      orders30d: orderRecords30d || latestMetric('orders_30d'),
      revenue30d: revenueByCurrency30d.length === 1 ? (revenueByCurrency30d[0]?.value ?? 0) : latestMetric('revenue_30d'),
      revenueByCurrency30d,
    };
  }

  listAuditLogs(tenantId: string, limit = 100): DbRow[] {
    return this.db.all(`SELECT id, action, entity_type AS entityType, entity_id AS entityId,
      detail_json AS detail, created_at AS createdAt FROM audit_logs WHERE tenant_id = ? ORDER BY id DESC LIMIT ?`,
    tenantId, Math.min(Math.max(limit, 1), 500)).map((row) => ({ ...row, detail: json(row.detail, {}) }));
  }

  audit(tenantId: string, action: string, entityType: string, entityId: string | null, detail: unknown): void {
    this.db.run(`INSERT INTO audit_logs(tenant_id, action, entity_type, entity_id, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`, tenantId, action, entityType, entityId, JSON.stringify(detail ?? {}), new Date().toISOString());
  }
}
