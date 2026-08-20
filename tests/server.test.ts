import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/server.js';

test('HTTP API exposes dashboard, support and dry-run publishing', async () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  const app = await createApp({ databaseFile: ':memory:', startWorker: false, serveStatic: false });
  try {
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().ok, true);

    const dashboard = await app.inject({ method: 'GET', url: '/api/dashboard?tenantId=demo' });
    assert.equal(dashboard.statusCode, 200);
    assert.equal(dashboard.json().dashboard.products, 3);

    const connectors = await app.inject({ method: 'GET', url: '/api/connectors' });
    assert.equal(connectors.statusCode, 200);
    assert(connectors.json().connectors.some((item: { adapter: string }) => item.adapter === 'shopify'));

    const connectionResponse = await app.inject({
      method: 'POST', url: '/api/connections',
      payload: { tenantId: 'demo', platform: 'shopify', adapter: 'shopify', displayName: 'Shop test', config: { shop: 'test.myshopify.com' } },
    });
    assert.equal(connectionResponse.statusCode, 201);
    assert.equal(connectionResponse.json().connection.status, 'needs_auth');
    const connectionId = connectionResponse.json().connection.id;
    const patched = await app.inject({
      method: 'PATCH', url: `/api/connections/${connectionId}`,
      payload: { tenantId: 'demo', secrets: { accessToken: 'token' } },
    });
    assert.equal(patched.statusCode, 200);
    assert.equal(patched.json().connection.status, 'ready');
    assert.equal('secrets' in patched.json().connection, false);
    const sync = await app.inject({
      method: 'POST', url: '/api/sync-jobs',
      payload: { tenantId: 'demo', connectionId, resources: ['products'], runNow: false },
    });
    assert.equal(sync.statusCode, 201);
    assert.equal(sync.json().job.status, 'pending');

    const support = await app.inject({
      method: 'POST', url: '/api/support/answer',
      payload: { tenantId: 'demo', question: '物流多久送到？', channel: 'test' },
    });
    assert.equal(support.statusCode, 200);
    assert.match(support.json().answer.text, /工作日/);
    assert.equal(support.json().answer.provider, 'faq');

    const queued = await app.inject({
      method: 'POST', url: '/api/publish-jobs',
      payload: { tenantId: 'demo', platform: 'facebook', content: 'test post', dryRun: true, runNow: false },
    });
    assert.equal(queued.statusCode, 201);
    const jobId = queued.json().job.id;
    const executed = await app.inject({ method: 'POST', url: `/api/publish-jobs/${jobId}/run?tenantId=demo` });
    assert.equal(executed.statusCode, 200);
    assert.equal(executed.json().job.status, 'completed');
  } finally {
    await app.close();
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test('management pages and local Tabler assets are served', async () => {
  const app = await createApp({ databaseFile: ':memory:', startWorker: false, serveStatic: true });
  try {
    for (const path of ['/overview', '/products', '/automation', '/sync', '/support', '/connections']) {
      const response = await app.inject({ method: 'GET', url: path });
      assert.equal(response.statusCode, 200, path);
      assert.match(response.body, /data-page="overview"/);
    }

    const tabler = await app.inject({ method: 'GET', url: '/vendor/tabler/css/tabler.min.css' });
    assert.equal(tabler.statusCode, 200);
    assert.match(tabler.headers['content-type'] || '', /text\/css/);

    const icons = await app.inject({ method: 'GET', url: '/vendor/tabler-icons/tabler-icons.min.css' });
    assert.equal(icons.statusCode, 200);
    assert.match(icons.headers['content-type'] || '', /text\/css/);
  } finally {
    await app.close();
  }
});
