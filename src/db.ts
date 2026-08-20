import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type DbRow = Record<string, unknown>;

export class CommerceDb {
  readonly raw: DatabaseSync;

  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.raw = new DatabaseSync(filename);
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    this.migrate();
  }

  close(): void { this.raw.close(); }

  run(sql: string, ...params: SQLInputValue[]) {
    return this.raw.prepare(sql).run(...params);
  }

  get<T extends DbRow = DbRow>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  all<T extends DbRow = DbRow>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  transaction<T>(work: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }

  private migrate(): void {
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS tenants (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        adapter TEXT NOT NULL,
        display_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'configured',
        config_json TEXT NOT NULL DEFAULT '{}',
        secrets_enc TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS oauth_states (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        adapter TEXT NOT NULL,
        state_hash TEXT NOT NULL UNIQUE,
        redirect_uri TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS oauth_states_valid ON oauth_states(state_hash, adapter, expires_at, used_at);

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        external_id TEXT,
        url TEXT NOT NULL,
        ownership TEXT NOT NULL CHECK (ownership IN ('own', 'competitor')),
        title TEXT NOT NULL,
        brand TEXT,
        description TEXT,
        currency TEXT,
        price REAL,
        availability TEXT,
        image_url TEXT,
        raw_json TEXT NOT NULL DEFAULT '{}',
        observed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, platform, url)
      );

      CREATE TABLE IF NOT EXISTS metric_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        value REAL NOT NULL,
        unit TEXT,
        source TEXT NOT NULL,
        confidence REAL NOT NULL,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS metrics_product_time ON metric_observations(product_id, observed_at DESC);

      CREATE TABLE IF NOT EXISTS collection_jobs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        url TEXT NOT NULL,
        ownership TEXT NOT NULL,
        status TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        interval_minutes INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        result_product_id TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS collection_jobs_due ON collection_jobs(status, scheduled_at);

      CREATE TABLE IF NOT EXISTS sync_jobs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        resources_json TEXT NOT NULL,
        cursor_json TEXT NOT NULL DEFAULT '{}',
        counts_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        interval_minutes INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sync_jobs_due ON sync_jobs(status, scheduled_at);

      CREATE TABLE IF NOT EXISTS platform_records (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        resource_type TEXT NOT NULL,
        external_id TEXT NOT NULL,
        occurred_at TEXT,
        summary_json TEXT NOT NULL DEFAULT '{}',
        raw_json TEXT NOT NULL DEFAULT '{}',
        observed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(tenant_id, connection_id, resource_type, external_id)
      );
      CREATE INDEX IF NOT EXISTS platform_records_lookup
        ON platform_records(tenant_id, resource_type, occurred_at DESC, observed_at DESC);

      CREATE TABLE IF NOT EXISTS publish_jobs (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        connection_id TEXT REFERENCES connections(id) ON DELETE SET NULL,
        content TEXT NOT NULL,
        media_json TEXT NOT NULL DEFAULT '[]',
        mode TEXT NOT NULL,
        dry_run INTEGER NOT NULL DEFAULT 1,
        scheduled_at TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        external_id TEXT,
        release_url TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS publish_jobs_due ON publish_jobs(status, scheduled_at);

      CREATE TABLE IF NOT EXISTS knowledge_documents (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        channel TEXT NOT NULL,
        external_id TEXT,
        contact_name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        handoff INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        provider TEXT,
        confidence REAL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS audit_tenant_time ON audit_logs(tenant_id, created_at DESC);
    `);
  }

  seedDemo(): void {
    const existing = this.get<{ count: number }>('SELECT COUNT(*) AS count FROM tenants');
    if ((existing?.count ?? 0) > 0) return;
    const now = new Date().toISOString();
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    this.transaction(() => {
      this.run('INSERT INTO tenants(id, name, created_at) VALUES (?, ?, ?)', 'demo', '演示电商品牌', now);
      const products = [
        ['demo-own-1', 'shopify', 'gid://shopify/Product/1001', 'https://demo.example/products/travel-mug', 'own', '真空保温随行杯 600ml', 'NorthPeak', 'USD', 29.99, 'in_stock', 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?w=600'],
        ['demo-competitor-1', 'amazon', 'B0DEMO1001', 'https://www.amazon.com/dp/B0DEMO1001', 'competitor', 'Stainless Steel Travel Mug', 'RivalOne', 'USD', 25.49, 'in_stock', 'https://images.unsplash.com/photo-1520031607889-97ba0c7190ff?w=600'],
        ['demo-competitor-2', 'aliexpress', '100500000001', 'https://www.aliexpress.com/item/100500000001.html', 'competitor', 'Portable Vacuum Coffee Tumbler', 'OEM Direct', 'USD', 12.80, 'in_stock', 'https://images.unsplash.com/photo-1577937927133-66ef06acdf18?w=600'],
      ] as const;
      for (const product of products) {
        this.run(`INSERT INTO products(id, tenant_id, platform, external_id, url, ownership, title, brand, currency, price, availability, image_url, raw_json, observed_at, created_at, updated_at)
          VALUES (?, 'demo', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?)`, ...product.slice(0, 12), now, now, now);
      }
      const metrics = [
        ['demo-own-1', 'orders_30d', 842, 'orders', 'official_api', 1],
        ['demo-own-1', 'revenue_30d', 24162, 'USD', 'official_api', 1],
        ['demo-competitor-1', 'rating', 4.6, 'stars', 'public_page', 0.98],
        ['demo-competitor-1', 'review_count', 2381, 'reviews', 'public_page', 0.98],
        ['demo-competitor-1', 'bought_past_month', 900, 'displayed_count', 'public_page', 0.9],
        ['demo-competitor-2', 'displayed_sold_count', 3000, 'items', 'public_page', 0.9],
      ] as const;
      for (const metric of metrics) {
        this.run('INSERT INTO metric_observations(product_id, name, value, unit, source, confidence, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?)', ...metric, yesterday);
      }
      const docs = [
        ['kb-shipping', '物流时效', '美国标准配送通常为 5–8 个工作日，加急配送为 2–3 个工作日。订单发货后会发送带有追踪链接的邮件。', '["shipping","delivery"]'],
        ['kb-return', '退换货政策', '未使用且包装完整的商品可在签收后 30 天内申请退货。质量问题请提供订单号和照片，由人工客服优先处理。', '["return","refund"]'],
        ['kb-product', '保温杯产品说明', '600ml 随行杯采用 304 不锈钢双层真空结构，建议手洗，不适用于微波炉。正常使用可保温约 8 小时、保冷约 12 小时。', '["product","mug"]'],
      ] as const;
      for (const doc of docs) {
        this.run('INSERT INTO knowledge_documents(id, tenant_id, title, content, tags_json, created_at, updated_at) VALUES (?, \'demo\', ?, ?, ?, ?, ?)', ...doc, now, now);
      }
      this.run(`INSERT INTO connections(id, tenant_id, platform, adapter, display_name, status, config_json, secrets_enc, created_at, updated_at)
        VALUES ('demo-mock-facebook', 'demo', 'facebook', 'mock', 'Facebook 演示账号', 'ready', '{}', '', ?, ?)`, now, now);
      this.run(`INSERT INTO publish_jobs(id, tenant_id, platform, connection_id, content, media_json, mode, dry_run, scheduled_at, status, external_id, created_at, updated_at)
        VALUES ('demo-publish-1', 'demo', 'facebook', 'demo-mock-facebook', '新品保温杯上线：轻便、防漏，适合通勤与旅行。', '[]', 'now', 1, ?, 'completed', 'dryrun_demo-publish-1', ?, ?)`, yesterday, yesterday, yesterday);
      this.run(`INSERT INTO conversations(id, tenant_id, channel, contact_name, status, handoff, created_at, updated_at)
        VALUES ('demo-conversation-1', 'demo', 'instagram', 'Alex', 'open', 0, ?, ?)`, yesterday, now);
      this.run(`INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES
        ('demo-message-1', 'demo-conversation-1', 'customer', '这个杯子可以放洗碗机吗？', ?),
        ('demo-message-2', 'demo-conversation-1', 'assistant', '建议手洗，以保护杯身涂层和真空密封结构。杯子不适用于微波炉。', ?)`, yesterday, now);
    });
  }
}
