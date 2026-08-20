import { collectPublicProduct } from './collectors/public-page.js';
import { syncConnection } from './connectors/sync.js';
import { publishJob } from './publishers.js';
import type { CommerceRepository } from './repository.js';

export class JobWorker {
  private timer?: NodeJS.Timeout;
  private working = false;

  constructor(private readonly repository: CommerceRepository) {}

  async runCollection(id?: string): Promise<boolean> {
    const job = this.repository.claimDueCollectionJob(id);
    if (!job) return false;
    try {
      const snapshot = await collectPublicProduct({
        url: job.url,
        ownership: job.ownership,
        platform: job.platform,
      });
      const product = this.repository.upsertProduct(job.tenantId, snapshot);
      this.repository.completeCollectionJob(job, product.id);
    } catch (error) {
      this.repository.failCollectionJob(job, error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  async runPublish(id?: string): Promise<boolean> {
    const job = this.repository.claimDuePublishJob(id);
    if (!job) return false;
    try {
      const connection = job.connectionId
        ? this.repository.getConnectionWithSecrets(job.tenantId, job.connectionId)
        : undefined;
      const result = await publishJob(job, connection);
      this.repository.completePublishJob(job, result);
    } catch (error) {
      this.repository.failPublishJob(job, error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  async runSync(id?: string): Promise<boolean> {
    const job = this.repository.claimDueSyncJob(id);
    if (!job) return false;
    try {
      const connection = this.repository.getConnectionWithSecrets(job.tenantId, job.connectionId);
      if (!connection) throw new Error('同步连接不存在');
      const result = await syncConnection(connection, job.resources, job.cursor);
      for (const product of result.products) this.repository.upsertProduct(job.tenantId, product);
      for (const record of result.records) {
        this.repository.upsertPlatformRecord(job.tenantId, job.connectionId, job.platform, record);
      }
      if (result.secretUpdates && Object.keys(result.secretUpdates).length) {
        this.repository.updateConnectionSecrets(job.tenantId, job.connectionId, result.secretUpdates);
      } else {
        this.repository.updateConnectionStatus(job.tenantId, job.connectionId, 'ready', result.account ?? {});
      }
      const counts: Record<string, number> = {};
      for (const record of result.records) counts[record.resourceType] = (counts[record.resourceType] ?? 0) + 1;
      counts.products = Math.max(counts.products ?? 0, result.products.length);
      this.repository.completeSyncJob(job, { cursor: result.cursor, counts });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const authError = /\b(401|403)\b|invalid[_ ]grant|expired token|access token|授权|凭据/i.test(message);
      this.repository.updateConnectionStatus(job.tenantId, job.connectionId, authError ? 'needs_auth' : 'error', { error: message });
      this.repository.failSyncJob(job, message);
    }
    return true;
  }

  async tick(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      for (let processed = 0; processed < 10; processed += 1) {
        const [collection, publish, sync] = await Promise.all([this.runCollection(), this.runPublish(), this.runSync()]);
        if (!collection && !publish && !sync) break;
      }
    } finally {
      this.working = false;
    }
  }

  start(intervalMs = Number(process.env.WORKER_INTERVAL_MS ?? 5000)): void {
    if (this.timer || intervalMs <= 0) return;
    this.timer = setInterval(() => void this.tick(), Math.max(intervalMs, 1000));
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }
}
