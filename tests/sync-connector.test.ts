import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { CommerceDb } from '../src/db.js';
import { CommerceRepository } from '../src/repository.js';
import { JobWorker } from '../src/workers.js';

test('Walmart connector refreshes credentials and syncs products, inventory, orders and returns', async () => {
  const previousPrivate = process.env.ALLOW_PRIVATE_INTEGRATIONS;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.ALLOW_PRIVATE_INTEGRATIONS = 'true';
  process.env.NODE_ENV = 'test';
  const orderDate = new Date().toISOString();
  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    if (request.url === '/v3/token' && request.method === 'POST') {
      response.end(JSON.stringify({ access_token: 'access-1', expires_in: 900 }));
    } else if (request.url === '/v3/items?limit=200&offset=0') {
      response.end(JSON.stringify({ items: [{ sku: 'SKU-1', wpid: 'WPID-1', productName: 'Test item', publishedStatus: 'PUBLISHED', price: { amount: 12.5, currency: 'USD' } }] }));
    } else if (request.url === '/v3/inventory?sku=SKU-1') {
      response.end(JSON.stringify({ sku: 'SKU-1', quantity: { amount: 7, unit: 'EACH' } }));
    } else if (request.url?.startsWith('/v3/orders?')) {
      response.end(JSON.stringify({ orders: [{
        purchaseOrderId: 'PO-1', customerOrderId: 'CO-1', orderDate,
        orderLines: { orderLine: [{
          charges: { charge: [{ chargeAmount: { amount: 12.5, currency: 'USD' } }] },
          orderLineStatuses: { orderLineStatus: [{ status: 'Acknowledged' }] },
        }] },
      }] }));
    } else if (request.url?.startsWith('/v3/returns?')) {
      response.end(JSON.stringify({ returnOrders: [{ returnOrderId: 'RET-1', returnOrderStatus: 'INITIATED', customerOrderId: 'CO-1', returnOrderDate: orderDate }] }));
    } else {
      response.statusCode = 404; response.end(JSON.stringify({ error: request.url }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');

  const db = new CommerceDb(':memory:');
  db.seedDemo();
  const repository = new CommerceRepository(db);
  try {
    const connection = repository.createConnection({
      tenantId: 'demo', platform: 'walmart', adapter: 'walmart', displayName: 'Walmart test',
      config: { baseUrl: `http://127.0.0.1:${address.port}`, maxPages: 1 },
      secrets: { clientId: 'client', clientSecret: 'secret' },
    });
    const job = repository.createSyncJob({
      tenantId: 'demo', connectionId: connection.id,
      resources: ['products', 'inventory', 'orders', 'returns'], maxAttempts: 1,
    });
    const worker = new JobWorker(repository);
    assert.equal(await worker.runSync(job.id), true);
    const completed = repository.getSyncJob('demo', job.id);
    assert.equal(completed?.status, 'completed');
    assert.deepEqual(completed?.counts, { products: 1, inventory: 1, orders: 1, returns: 1 });
    assert.equal(repository.listProducts('demo', { platform: 'walmart' }).length, 1);
    assert.equal(repository.listPlatformRecords('demo', { resourceType: 'inventory' })[0]?.summary.quantity, 7);
    assert.equal(repository.listPlatformRecords('demo', { resourceType: 'orders' })[0]?.summary.total, 12.5);
    assert.equal(repository.getConnectionWithSecrets('demo', connection.id)?.secrets.accessToken, 'access-1');
  } finally {
    db.close();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previousPrivate === undefined) delete process.env.ALLOW_PRIVATE_INTEGRATIONS; else process.env.ALLOW_PRIVATE_INTEGRATIONS = previousPrivate;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = previousNodeEnv;
  }
});
