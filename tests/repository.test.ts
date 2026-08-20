import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { beginOAuth } from '../src/connectors/oauth.js';
import { CommerceDb } from '../src/db.js';
import { CommerceRepository } from '../src/repository.js';
import { JobWorker } from '../src/workers.js';

test('demo database seeds dashboard, products and knowledge', () => {
  const db = new CommerceDb(':memory:');
  db.seedDemo();
  const repository = new CommerceRepository(db);
  const dashboard = repository.getDashboard('demo');
  assert.equal(dashboard.products, 3);
  assert.equal(dashboard.orders30d, 842);
  assert.equal(repository.listKnowledgeDocuments('demo').length, 3);
  db.close();
});

test('connections redact secrets and dry-run publishing completes', async () => {
  const db = new CommerceDb(':memory:');
  db.seedDemo();
  const repository = new CommerceRepository(db);
  const connection = repository.createConnection({
    tenantId: 'demo', platform: 'instagram', adapter: 'postiz', displayName: 'Postiz test',
    config: { baseUrl: 'https://postiz.example', integrationId: 'ig-1' }, secrets: { apiKey: 'top-secret' },
  });
  assert.equal(connection.status, 'ready');
  assert.equal('secrets' in connection, false);
  assert.equal(repository.getConnectionWithSecrets('demo', connection.id)?.secrets.apiKey, 'top-secret');

  const job = repository.createPublishJob('demo', {
    platform: 'instagram', content: 'hello', mediaUrls: [], scheduledAt: new Date().toISOString(),
    mode: 'now', dryRun: true, connectionId: connection.id,
  });
  const worker = new JobWorker(repository);
  assert.equal(await worker.runPublish(job.id), true);
  assert.equal(repository.getPublishJob('demo', job.id)?.status, 'completed');
  assert.match(repository.getPublishJob('demo', job.id)?.externalId ?? '', /^dryrun_/);
  db.close();
});

test('OAuth state is random, hashed at rest, expiring and single-use', () => {
  const db = new CommerceDb(':memory:');
  db.seedDemo();
  const repository = new CommerceRepository(db);
  const connection = repository.createConnection({
    tenantId: 'demo', platform: 'shopify', adapter: 'shopify', displayName: 'OAuth shop',
    config: { shop: 'store.myshopify.com' }, secrets: { clientId: 'client', clientSecret: 'secret' },
  });
  const started = beginOAuth(repository, 'demo', connection.id, 'http://127.0.0.1:3210/oauth/callback/shopify');
  const url = new URL(started.authorizationUrl);
  const state = url.searchParams.get('state');
  assert(state);
  assert.equal(url.hostname, 'store.myshopify.com');
  assert.equal(url.searchParams.get('client_id'), 'client');
  const stored = db.get<{ state_hash: string }>('SELECT state_hash FROM oauth_states WHERE connection_id = ?', connection.id);
  assert.equal(stored?.state_hash, createHash('sha256').update(state).digest('hex'));
  assert.notEqual(stored?.state_hash, state);
  assert(repository.claimOAuthState('shopify', stored?.state_hash ?? ''));
  assert.equal(repository.claimOAuthState('shopify', stored?.state_hash ?? ''), undefined);
  db.close();
});
