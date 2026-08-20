import { createHmac, randomUUID } from 'node:crypto';
import type {
  ConnectorSyncOutput,
  PlatformRecordInput,
  ProductSnapshot,
  SecretConnectionRecord,
  SyncResource,
} from '../types.js';
import { accessTokenFor } from './auth.js';
import { finite, formBody, isoOrNow, jsonRequest, list, object, path, string } from './http.js';

function output(): ConnectorSyncOutput {
  return { products: [], records: [] };
}

function configuredNumber(connection: SecretConnectionRecord, key: string, fallback: number): number {
  return Math.min(Math.max(finite(connection.config[key]) ?? fallback, 1), 50);
}

function record(
  resourceType: SyncResource,
  externalId: unknown,
  raw: unknown,
  summary: Record<string, unknown>,
  occurredAt?: unknown,
): PlatformRecordInput | undefined {
  const id = string(externalId);
  if (!id) return undefined;
  return { resourceType, externalId: id, occurredAt: occurredAt ? isoOrNow(occurredAt) : undefined, summary, raw: object(raw) };
}

function findArray(value: unknown, preferredKeys: string[], depth = 0): unknown[] {
  if (Array.isArray(value)) return value;
  if (depth > 5 || !value || typeof value !== 'object') return [];
  const current = object(value);
  for (const key of preferredKeys) if (Array.isArray(current[key])) return current[key] as unknown[];
  for (const child of Object.values(current)) {
    const found = findArray(child, preferredKeys, depth + 1);
    if (found.length) return found;
  }
  return [];
}

function firstImage(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(firstImage).find(Boolean);
  const item = object(value);
  return string(item.url ?? item.imageUrl ?? item.imageURL ?? path(item, 'preview.image.url'));
}

async function shopifySync(connection: SecretConnectionRecord, resources: SyncResource[]): Promise<ConnectorSyncOutput> {
  const result = output();
  const { accessToken, updates } = await accessTokenFor(connection);
  result.secretUpdates = updates;
  const shop = string(connection.config.shop)?.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!shop) throw new Error('Shopify 连接缺少 shop');
  const apiVersion = string(connection.config.apiVersion) ?? '2026-07';
  const endpoint = `https://${shop}/admin/api/${apiVersion}/graphql.json`;
  const pages = configuredNumber(connection, 'maxPages', 10);
  const graphql = async (query: string, variables: Record<string, unknown>) => {
    const response = await jsonRequest(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-access-token': accessToken },
      body: JSON.stringify({ query, variables }),
    }, { label: 'Shopify GraphQL' });
    const errors = list(response.errors);
    if (errors.length) throw new Error(`Shopify GraphQL: ${JSON.stringify(errors).slice(0, 1500)}`);
    return object(response.data);
  };

  if (resources.includes('products') || resources.includes('inventory')) {
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const data = await graphql(`query CommercePilotProducts($cursor: String) {
        products(first: 100, after: $cursor, sortKey: UPDATED_AT) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id handle title descriptionHtml vendor status updatedAt onlineStoreUrl totalInventory
            featuredMedia { preview { image { url } } }
            priceRangeV2 { minVariantPrice { amount currencyCode } }
            variants(first: 100) { nodes { id sku price inventoryQuantity availableForSale updatedAt } }
          }
        }
      }`, { cursor });
      const products = object(data.products);
      for (const rawValue of list(products.nodes)) {
        const raw = object(rawValue);
        const money = object(path(raw, 'priceRangeV2.minVariantPrice'));
        const id = string(raw.id);
        if (!id) continue;
        const observedAt = new Date().toISOString();
        const totalInventory = finite(raw.totalInventory);
        result.products.push({
          platform: 'shopify', externalId: id, ownership: 'own',
          url: string(raw.onlineStoreUrl) ?? `https://${shop}/products/${encodeURIComponent(string(raw.handle) ?? id)}`,
          title: string(raw.title) ?? id, brand: string(raw.vendor), description: string(raw.descriptionHtml),
          currency: string(money.currencyCode), price: finite(money.amount), availability: totalInventory === 0 ? 'out_of_stock' : 'in_stock',
          imageUrl: firstImage(raw.featuredMedia), raw, observedAt,
          metrics: totalInventory === undefined ? [] : [{ name: 'inventory', value: totalInventory, unit: 'items', source: 'official_api', confidence: 1, observedAt }],
        });
        if (resources.includes('products')) {
          const item = record('products', id, raw, { title: raw.title, status: raw.status, inventory: totalInventory, price: money.amount }, raw.updatedAt);
          if (item) result.records.push(item);
        }
        if (resources.includes('inventory')) {
          const item = record('inventory', id, raw, { title: raw.title, totalInventory, variants: list(path(raw, 'variants.nodes')).length }, raw.updatedAt);
          if (item) result.records.push(item);
        }
      }
      const pageInfo = object(products.pageInfo);
      cursor = string(pageInfo.endCursor);
      if (!pageInfo.hasNextPage || !cursor) break;
    }
  }

  if (resources.includes('orders')) {
    let cursor: string | undefined;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const data = await graphql(`query CommercePilotOrders($cursor: String) {
        orders(first: 100, after: $cursor, sortKey: CREATED_AT, reverse: true) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id name createdAt updatedAt displayFinancialStatus displayFulfillmentStatus cancelledAt
            currentTotalPriceSet { shopMoney { amount currencyCode } }
            lineItems(first: 100) { nodes { id name sku quantity originalUnitPriceSet { shopMoney { amount currencyCode } } } }
          }
        }
      }`, { cursor });
      const orders = object(data.orders);
      for (const rawValue of list(orders.nodes)) {
        const raw = object(rawValue);
        const money = object(path(raw, 'currentTotalPriceSet.shopMoney'));
        const item = record('orders', raw.id ?? raw.name, raw, {
          name: raw.name, financialStatus: raw.displayFinancialStatus, fulfillmentStatus: raw.displayFulfillmentStatus,
          total: finite(money.amount), currency: money.currencyCode,
        }, raw.createdAt);
        if (item) result.records.push(item);
      }
      const pageInfo = object(orders.pageInfo);
      cursor = string(pageInfo.endCursor);
      if (!pageInfo.hasNextPage || !cursor) break;
    }
  }
  return result;
}

function amazonHeaders(accessToken: string): Record<string, string> {
  return {
    'x-amz-access-token': accessToken,
    'x-amz-date': new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''),
    'user-agent': 'CommercePilot/0.2 (Language=TypeScript)',
    accept: 'application/json',
  };
}

async function amazonSync(connection: SecretConnectionRecord, resources: SyncResource[]): Promise<ConnectorSyncOutput> {
  const result = output();
  const { accessToken, updates } = await accessTokenFor(connection);
  result.secretUpdates = updates;
  const endpoint = (string(connection.config.endpoint) ?? 'https://sellingpartnerapi-na.amazon.com').replace(/\/+$/, '');
  const sellerId = string(connection.config.sellerId);
  const marketplaceId = string(connection.config.marketplaceId);
  if (!sellerId || !marketplaceId) throw new Error('Amazon SP-API 缺少 sellerId/marketplaceId');
  const pages = configuredNumber(connection, 'maxPages', 10);
  if (resources.includes('products') || resources.includes('inventory')) {
    let pageToken: string | undefined;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const params = new URLSearchParams({ marketplaceIds: marketplaceId, includedData: 'summaries,attributes,issues,offers,fulfillmentAvailability', pageSize: '20' });
      if (pageToken) params.set('pageToken', pageToken);
      const payload = await jsonRequest(`${endpoint}/listings/2021-08-01/items/${encodeURIComponent(sellerId)}?${params}`, { headers: amazonHeaders(accessToken) }, { label: 'Amazon Listings Items' });
      for (const rawValue of list(payload.items)) {
        const raw = object(rawValue);
        const summary = object(list(raw.summaries)[0]);
        const offer = object(list(raw.offers)[0]);
        const price = object(offer.price);
        const inventory = list(raw.fulfillmentAvailability).reduce<number>((sum, entry) => sum + (finite(object(entry).quantity) ?? 0), 0);
        const asin = string(summary.asin ?? path(raw, 'identifiers.marketplaceASIN.asin'));
        const sku = string(raw.sku);
        if (!sku) continue;
        const observedAt = new Date().toISOString();
        result.products.push({
          platform: 'amazon', externalId: asin ?? sku, ownership: 'own',
          url: asin ? `${string(connection.config.marketplaceWebUrl) ?? 'https://www.amazon.com'}/dp/${encodeURIComponent(asin)}` : `urn:amazon:sku:${sku}`,
          title: string(summary.itemName) ?? sku, brand: string(path(raw, 'attributes.brand.0.value')),
          currency: string(price.currencyCode), price: finite(price.amount), availability: inventory > 0 ? 'in_stock' : 'out_of_stock',
          imageUrl: firstImage(summary.mainImage), raw, observedAt,
          metrics: [{ name: 'inventory', value: inventory, unit: 'items', source: 'official_api', confidence: 1, observedAt }],
        });
        if (resources.includes('products')) {
          const item = record('products', sku, raw, { asin, sku, title: summary.itemName, inventory, price: price.amount }, summary.lastUpdatedDate);
          if (item) result.records.push(item);
        }
        if (resources.includes('inventory')) {
          const item = record('inventory', sku, raw, { asin, sku, quantity: inventory }, summary.lastUpdatedDate);
          if (item) result.records.push(item);
        }
      }
      pageToken = string(object(payload.pagination).nextToken);
      if (!pageToken) break;
    }
  }
  if (resources.includes('orders')) {
    let nextToken: string | undefined;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const params = new URLSearchParams();
      if (nextToken) params.set('NextToken', nextToken);
      else {
        params.set('MarketplaceIds', marketplaceId);
        params.set('CreatedAfter', string(connection.config.ordersCreatedAfter) ?? new Date(Date.now() - 30 * 86_400_000).toISOString());
      }
      const payload = object((await jsonRequest(`${endpoint}/orders/v0/orders?${params}`, { headers: amazonHeaders(accessToken) }, { label: 'Amazon Orders' })).payload);
      for (const rawValue of list(payload.Orders)) {
        const raw = object(rawValue);
        const total = object(raw.OrderTotal);
        const item = record('orders', raw.AmazonOrderId, raw, {
          status: raw.OrderStatus, fulfillmentChannel: raw.FulfillmentChannel,
          total: finite(total.Amount), currency: total.CurrencyCode, items: finite(raw.NumberOfItemsShipped),
        }, raw.PurchaseDate);
        if (item) result.records.push(item);
      }
      nextToken = string(payload.NextToken);
      if (!nextToken) break;
    }
  }
  return result;
}

async function ebaySync(connection: SecretConnectionRecord, resources: SyncResource[]): Promise<ConnectorSyncOutput> {
  const result = output();
  const { accessToken, updates } = await accessTokenFor(connection);
  result.secretUpdates = updates;
  const base = (string(connection.config.apiBaseUrl) ?? 'https://api.ebay.com').replace(/\/+$/, '');
  const headers = { authorization: `Bearer ${accessToken}`, accept: 'application/json', 'content-language': string(connection.config.contentLanguage) ?? 'en-US' };
  const pages = configuredNumber(connection, 'maxPages', 10);
  const mode = string(connection.config.mode) ?? 'seller';
  if (mode === 'browse' && resources.includes('products')) {
    const queries = Array.isArray(connection.config.searchQueries) ? connection.config.searchQueries.map(string).filter(Boolean) as string[] : [];
    if (!queries.length) throw new Error('eBay Browse 模式需要 searchQueries');
    for (const query of queries) {
      const payload = await jsonRequest(`${base}/buy/browse/v1/item_summary/search?q=${encodeURIComponent(query)}&limit=200`, {
        headers: { ...headers, 'x-ebay-c-marketplace-id': string(connection.config.marketplaceId) ?? 'EBAY_US' },
      }, { label: 'eBay Browse' });
      for (const rawValue of list(payload.itemSummaries)) {
        const raw = object(rawValue); const price = object(raw.price); const id = string(raw.itemId);
        if (!id) continue;
        const observedAt = new Date().toISOString();
        result.products.push({
          platform: 'ebay', externalId: id, ownership: 'competitor', url: string(raw.itemWebUrl) ?? `urn:ebay:item:${id}`,
          title: string(raw.title) ?? id, currency: string(price.currency), price: finite(price.value),
          availability: string(raw.itemEndDate) && Date.parse(String(raw.itemEndDate)) < Date.now() ? 'ended' : 'available',
          imageUrl: firstImage(raw.image), raw, observedAt, metrics: [],
        });
        const item = record('products', id, raw, { title: raw.title, price: price.value, currency: price.currency, seller: path(raw, 'seller.username') });
        if (item) result.records.push(item);
      }
    }
    return result;
  }
  if (resources.includes('products') || resources.includes('inventory')) {
    let offset = 0;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const payload = await jsonRequest(`${base}/sell/inventory/v1/inventory_item?limit=100&offset=${offset}`, { headers }, { label: 'eBay Inventory' });
      const items = list(payload.inventoryItems);
      for (const rawValue of items) {
        const raw = object(rawValue); const product = object(raw.product); const sku = string(raw.sku); if (!sku) continue;
        const quantity = finite(raw.availability && path(raw, 'availability.shipToLocationAvailability.quantity')) ?? 0;
        const observedAt = new Date().toISOString();
        result.products.push({
          platform: 'ebay', externalId: sku, ownership: 'own', url: `urn:ebay:sku:${sku}`,
          title: string(product.title) ?? sku, brand: string(product.brand), description: string(product.description),
          availability: quantity > 0 ? 'in_stock' : 'out_of_stock', imageUrl: firstImage(product.imageUrls), raw, observedAt,
          metrics: [{ name: 'inventory', value: quantity, unit: 'items', source: 'official_api', confidence: 1, observedAt }],
        });
        if (resources.includes('products')) {
          const item = record('products', sku, raw, { sku, title: product.title, inventory: quantity }); if (item) result.records.push(item);
        }
        if (resources.includes('inventory')) {
          const item = record('inventory', sku, raw, { sku, quantity }); if (item) result.records.push(item);
        }
      }
      offset += items.length;
      if (!items.length || offset >= (finite(payload.total) ?? 0)) break;
    }
  }
  if (resources.includes('orders')) {
    let offset = 0;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const payload = await jsonRequest(`${base}/sell/fulfillment/v1/order?limit=100&offset=${offset}`, { headers }, { label: 'eBay Fulfillment' });
      const orders = list(payload.orders);
      for (const rawValue of orders) {
        const raw = object(rawValue); const pricing = object(raw.pricingSummary); const total = object(pricing.total);
        const item = record('orders', raw.orderId, raw, { status: raw.orderFulfillmentStatus, total: finite(total.value), currency: total.currency, buyer: path(raw, 'buyer.username') }, raw.creationDate);
        if (item) result.records.push(item);
      }
      offset += orders.length;
      if (!orders.length || offset >= (finite(payload.total) ?? 0)) break;
    }
  }
  return result;
}

async function walmartSync(connection: SecretConnectionRecord, resources: SyncResource[]): Promise<ConnectorSyncOutput> {
  const result = output();
  const { accessToken, updates } = await accessTokenFor(connection);
  result.secretUpdates = updates;
  const base = (string(connection.config.baseUrl) ?? 'https://marketplace.walmartapis.com').replace(/\/+$/, '');
  const baseHeaders: Record<string, string> = {
    'wm_sec.access_token': accessToken, accept: 'application/json',
    'wm_svc.name': string(connection.config.serviceName) ?? 'CommercePilot', 'wm_market': string(connection.config.market) ?? 'us',
  };
  if (string(connection.config.channelType)) baseHeaders['wm_consumer.channel.type'] = String(connection.config.channelType);
  const headers = (): Record<string, string> => ({ ...baseHeaders, 'wm_qos.correlation_id': randomUUID() });
  const pages = configuredNumber(connection, 'maxPages', 10);
  if (resources.includes('products') || resources.includes('inventory')) {
    let offset = 0;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const payload = await jsonRequest(`${base}/v3/items?limit=200&offset=${offset}`, { headers: headers() }, { label: 'Walmart Items' });
      const items = findArray(payload, ['ItemResponse', 'items', 'elements']);
      for (const rawValue of items) {
        const raw = object(rawValue); const sku = string(raw.sku); if (!sku) continue;
        const price = object(raw.price); const observedAt = new Date().toISOString();
        let inventory: number | undefined;
        let inventoryRaw: Record<string, unknown> | undefined;
        if (resources.includes('inventory')) {
          inventoryRaw = await jsonRequest(`${base}/v3/inventory?sku=${encodeURIComponent(sku)}`, { headers: headers() }, { label: 'Walmart Inventory' });
          inventory = finite(path(inventoryRaw, 'quantity.amount') ?? inventoryRaw.quantity);
          const inventoryItem = record('inventory', sku, inventoryRaw, { sku, quantity: inventory, unit: path(inventoryRaw, 'quantity.unit') });
          if (inventoryItem) result.records.push(inventoryItem);
        }
        result.products.push({
          platform: 'walmart', externalId: string(raw.wpid) ?? sku, ownership: 'own', url: `urn:walmart:sku:${sku}`,
          title: string(raw.productName ?? raw.title) ?? sku, currency: string(price.currency), price: finite(price.amount ?? raw.price),
          availability: inventory === undefined ? string(raw.publishedStatus) : inventory > 0 ? 'in_stock' : 'out_of_stock', imageUrl: firstImage(raw.imageUrl), raw, observedAt,
          metrics: inventory === undefined ? [] : [{ name: 'inventory', value: inventory, unit: 'items', source: 'official_api', confidence: 1, observedAt }],
        });
        if (resources.includes('products')) {
          const item = record('products', sku, raw, { sku, wpid: raw.wpid, title: raw.productName ?? raw.title, status: raw.publishedStatus, price: raw.price }); if (item) result.records.push(item);
        }
      }
      offset += items.length;
      if (!items.length || items.length < 200) break;
    }
  }
  if (resources.includes('orders')) {
    let nextCursor: string | undefined;
    for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
      const url = nextCursor
        ? `${base}/v3/orders?nextCursor=${encodeURIComponent(nextCursor)}`
        : `${base}/v3/orders?createdStartDate=${encodeURIComponent(string(connection.config.ordersCreatedAfter) ?? new Date(Date.now() - 30 * 86_400_000).toISOString())}&limit=200`;
      const payload = await jsonRequest(url, { headers: headers() }, { label: 'Walmart Orders' });
      const orders = findArray(payload, ['order', 'orders']);
      for (const rawValue of orders) {
        const raw = object(rawValue);
        const chargeValues = list(path(raw, 'orderLines.orderLine'))
          .flatMap((line) => list(path(line, 'charges.charge')))
          .map((charge) => object(path(charge, 'chargeAmount')));
        const total = chargeValues.reduce<number>((sum, amount) => sum + (finite(amount.amount) ?? 0), 0);
        const item = record('orders', raw.purchaseOrderId ?? raw.customerOrderId, raw, {
          customerOrderId: raw.customerOrderId, status: path(raw, 'orderLines.orderLine.0.orderLineStatuses.orderLineStatus.0.status'),
          total, currency: string(chargeValues[0]?.currency),
        }, raw.orderDate);
        if (item) result.records.push(item);
      }
      nextCursor = string(path(payload, 'list.meta.nextCursor') ?? payload.nextCursor);
      if (!nextCursor) break;
    }
  }
  if (resources.includes('returns')) {
    const payload = await jsonRequest(`${base}/v3/returns?returnOrderDate=${encodeURIComponent(string(connection.config.returnsAfter) ?? new Date(Date.now() - 30 * 86_400_000).toISOString())}&limit=200`, { headers: headers() }, { label: 'Walmart Returns' });
    for (const rawValue of findArray(payload, ['returnOrder', 'returnOrders'])) {
      const raw = object(rawValue); const item = record('returns', raw.returnOrderId, raw, { status: raw.returnOrderStatus, customerOrderId: raw.customerOrderId }, raw.returnOrderDate);
      if (item) result.records.push(item);
    }
  }
  return result;
}

async function googleMerchantSync(connection: SecretConnectionRecord): Promise<ConnectorSyncOutput> {
  const result = output();
  const { accessToken, updates } = await accessTokenFor(connection); result.secretUpdates = updates;
  const accountId = string(connection.config.accountId); if (!accountId) throw new Error('Google Merchant 连接缺少 accountId');
  const pages = configuredNumber(connection, 'maxPages', 10); let pageToken: string | undefined;
  for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
    const params = new URLSearchParams({ pageSize: '250' }); if (pageToken) params.set('pageToken', pageToken);
    const payload = await jsonRequest(`https://merchantapi.googleapis.com/products/v1/accounts/${encodeURIComponent(accountId)}/products?${params}`, { headers: { authorization: `Bearer ${accessToken}` } }, { label: 'Google Merchant Products' });
    for (const rawValue of list(payload.products)) {
      const raw = object(rawValue); const attributes = object(raw.productAttributes); const price = object(attributes.price);
      const id = string(raw.name ?? attributes.offerId); if (!id) continue; const observedAt = new Date().toISOString();
      result.products.push({
        platform: 'google', externalId: string(attributes.offerId) ?? id, ownership: 'own', url: string(attributes.link) ?? `urn:google-merchant:${id}`,
        title: string(attributes.title) ?? id, brand: string(attributes.brand), description: string(attributes.description),
        currency: string(price.currencyCode), price: finite(price.amountMicros) === undefined ? undefined : Number(price.amountMicros) / 1_000_000,
        availability: string(attributes.availability), imageUrl: string(attributes.imageLink), raw, observedAt, metrics: [],
      });
      const item = record('products', id, raw, { offerId: attributes.offerId, title: attributes.title, availability: attributes.availability, status: raw.productStatus }); if (item) result.records.push(item);
    }
    pageToken = string(payload.nextPageToken); if (!pageToken) break;
  }
  return result;
}

async function youtubeSync(connection: SecretConnectionRecord): Promise<ConnectorSyncOutput> {
  const result = output(); const channelId = string(connection.config.channelId); if (!channelId) throw new Error('YouTube 连接缺少 channelId');
  let token: string | undefined; let key: string | undefined = connection.secrets.apiKey;
  if (!key || connection.secrets.accessToken) { const auth = await accessTokenFor(connection); token = auth.accessToken; result.secretUpdates = auth.updates; }
  const authHeaders: Record<string, string> = token ? { authorization: `Bearer ${token}` } : {};
  const keyQuery = key ? `&key=${encodeURIComponent(key)}` : '';
  const channelPayload = await jsonRequest(`https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics,contentDetails&id=${encodeURIComponent(channelId)}${keyQuery}`, { headers: authHeaders }, { label: 'YouTube Channels' });
  const channel = object(list(channelPayload.items)[0]);
  const channelRecord = record('analytics', channel.id ?? channelId, channel, object(channel.statistics)); if (channelRecord) result.records.push(channelRecord);
  const uploads = string(path(channel, 'contentDetails.relatedPlaylists.uploads')); if (!uploads) return result;
  const pages = configuredNumber(connection, 'maxPages', 5); let pageToken: string | undefined;
  for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
    const params = new URLSearchParams({ part: 'snippet,contentDetails', playlistId: uploads, maxResults: '50' }); if (pageToken) params.set('pageToken', pageToken); if (key) params.set('key', key);
    const playlist = await jsonRequest(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`, { headers: authHeaders }, { label: 'YouTube Playlist Items' });
    const ids = list(playlist.items).map((item) => string(path(item, 'contentDetails.videoId'))).filter(Boolean) as string[];
    if (ids.length) {
      const detailParams = new URLSearchParams({ part: 'snippet,statistics,status,contentDetails', id: ids.join(',') }); if (key) detailParams.set('key', key);
      const details = await jsonRequest(`https://www.googleapis.com/youtube/v3/videos?${detailParams}`, { headers: authHeaders }, { label: 'YouTube Videos' });
      for (const rawValue of list(details.items)) {
        const raw = object(rawValue); const snippet = object(raw.snippet); const stats = object(raw.statistics);
        const item = record('content', raw.id, raw, { title: snippet.title, views: finite(stats.viewCount), likes: finite(stats.likeCount), comments: finite(stats.commentCount), privacyStatus: path(raw, 'status.privacyStatus') }, snippet.publishedAt);
        if (item) result.records.push(item);
      }
    }
    pageToken = string(playlist.nextPageToken); if (!pageToken) break;
  }
  return result;
}

async function metaSync(connection: SecretConnectionRecord): Promise<ConnectorSyncOutput> {
  const result = output(); const { accessToken, updates } = await accessTokenFor(connection); result.secretUpdates = updates;
  const version = string(connection.config.graphVersion) ?? 'v25.0'; const pages = configuredNumber(connection, 'maxPages', 5);
  const pageId = string(connection.config.pageId); const instagramUserId = string(connection.config.instagramUserId);
  const targets: Array<{ id: string; fields: string; platform: string }> = [];
  if (pageId) targets.push({ id: pageId, platform: 'facebook', fields: 'id,message,created_time,updated_time,permalink_url,full_picture,shares' });
  if (instagramUserId) targets.push({ id: instagramUserId, platform: 'instagram', fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count' });
  for (const target of targets) {
    let url: string | undefined = `https://graph.facebook.com/${version}/${encodeURIComponent(target.id)}/${target.platform === 'facebook' ? 'posts' : 'media'}?fields=${encodeURIComponent(target.fields)}&limit=100&access_token=${encodeURIComponent(accessToken)}`;
    for (let pageNumber = 0; pageNumber < pages && url; pageNumber += 1) {
      const payload = await jsonRequest(url, {}, { label: `Meta ${target.platform}` });
      for (const rawValue of list(payload.data)) {
        const raw = object(rawValue); const item = record('content', raw.id, raw, {
          platform: target.platform, text: raw.message ?? raw.caption, permalink: raw.permalink_url ?? raw.permalink,
          likes: finite(raw.like_count), comments: finite(raw.comments_count), shares: finite(path(raw, 'shares.count')),
        }, raw.created_time ?? raw.timestamp);
        if (item) result.records.push(item);
      }
      url = string(path(payload, 'paging.next'));
    }
  }
  return result;
}

async function tiktokSync(connection: SecretConnectionRecord): Promise<ConnectorSyncOutput> {
  const result = output(); const { accessToken, updates } = await accessTokenFor(connection); result.secretUpdates = updates;
  const pages = configuredNumber(connection, 'maxPages', 5); let cursor = 0;
  for (let pageNumber = 0; pageNumber < pages; pageNumber += 1) {
    const payload = await jsonRequest('https://open.tiktokapis.com/v2/video/list/?fields=id,title,video_description,duration,cover_image_url,embed_link,create_time,like_count,comment_count,share_count,view_count', {
      method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ max_count: 20, cursor }),
    }, { label: 'TikTok Video List' });
    const data = object(payload.data);
    for (const rawValue of list(data.videos)) {
      const raw = object(rawValue); const occurredAt = finite(raw.create_time) ? new Date(Number(raw.create_time) * 1000).toISOString() : undefined;
      const item = record('content', raw.id, raw, { title: raw.title ?? raw.video_description, views: finite(raw.view_count), likes: finite(raw.like_count), comments: finite(raw.comment_count), shares: finite(raw.share_count) }, occurredAt);
      if (item) result.records.push(item);
    }
    if (!data.has_more) break; cursor = finite(data.cursor) ?? 0;
  }
  return result;
}

function aliexpressSignature(params: Record<string, string>, secret: string): string {
  const canonical = Object.keys(params).sort().map((key) => `${key}${params[key]}`).join('');
  return createHmac('sha256', secret).update(canonical).digest('hex').toUpperCase();
}

async function aliexpressSync(connection: SecretConnectionRecord, resources: SyncResource[]): Promise<ConnectorSyncOutput> {
  const result = output(); const baseUrl = string(connection.config.baseUrl); const { appKey, appSecret, accessToken } = connection.secrets;
  if (!baseUrl || !appKey || !appSecret || !accessToken) throw new Error('AliExpress 连接缺少 baseUrl/appKey/appSecret/accessToken');
  const calls: Array<{ resource: SyncResource; method?: string; responsePath?: string }> = [];
  if (resources.includes('products')) calls.push({ resource: 'products', method: string(connection.config.productMethod), responsePath: string(connection.config.productResponsePath) });
  if (resources.includes('orders')) calls.push({ resource: 'orders', method: string(connection.config.orderMethod), responsePath: string(connection.config.orderResponsePath) });
  for (const call of calls) {
    if (!call.method) throw new Error(`AliExpress ${call.resource} 未配置 API method`);
    const params: Record<string, string> = {
      method: call.method, app_key: appKey, session: accessToken, timestamp: String(Date.now()),
      format: 'json', v: string(connection.config.apiVersion) ?? '2.0', sign_method: 'sha256',
    };
    const customParams = object(connection.config[`${call.resource}Params`]);
    for (const [key, value] of Object.entries(customParams)) params[key] = typeof value === 'string' ? value : JSON.stringify(value);
    params.sign = aliexpressSignature(params, appSecret);
    const payload = await jsonRequest(baseUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: formBody(params) }, { label: `AliExpress ${call.resource}` });
    const values = call.responsePath ? list(path(payload, call.responsePath)) : findArray(payload, call.resource === 'products' ? ['products', 'product_list', 'items'] : ['orders', 'order_list', 'items']);
    for (const rawValue of values) {
      const raw = object(rawValue); const id = raw.product_id ?? raw.item_id ?? raw.order_id ?? raw.id;
      if (call.resource === 'products') {
        const observedAt = new Date().toISOString(); const price = finite(raw.product_price ?? raw.price);
        const externalId = string(id); if (!externalId) continue;
        result.products.push({
          platform: 'aliexpress', externalId, ownership: 'own', url: string(raw.product_detail_url ?? raw.item_url) ?? `urn:aliexpress:${externalId}`,
          title: string(raw.subject ?? raw.product_title ?? raw.title) ?? externalId, currency: string(raw.currency_code ?? raw.currency), price,
          availability: string(raw.product_status_type ?? raw.status), imageUrl: firstImage(raw.main_image_url ?? raw.images), raw, observedAt, metrics: [],
        });
      }
      const item = record(call.resource, id, raw, call.resource === 'products'
        ? { title: raw.subject ?? raw.product_title ?? raw.title, price: raw.product_price ?? raw.price, status: raw.product_status_type ?? raw.status }
        : { status: raw.order_status ?? raw.status, total: raw.order_amount ?? raw.total_amount, currency: raw.currency_code ?? raw.currency },
      raw.gmt_create ?? raw.created_at ?? raw.order_time);
      if (item) result.records.push(item);
    }
  }
  return result;
}

export async function syncConnection(
  connection: SecretConnectionRecord,
  resources: SyncResource[],
  _cursor: Record<string, unknown> = {},
): Promise<ConnectorSyncOutput> {
  if (connection.status !== 'ready') throw new Error('连接尚未完成授权');
  switch (connection.adapter) {
    case 'shopify': return shopifySync(connection, resources);
    case 'amazon_sp_api': return amazonSync(connection, resources);
    case 'ebay': return ebaySync(connection, resources);
    case 'walmart': return walmartSync(connection, resources);
    case 'aliexpress': return aliexpressSync(connection, resources);
    case 'google_merchant': return googleMerchantSync(connection);
    case 'youtube': return youtubeSync(connection);
    case 'meta': return metaSync(connection);
    case 'tiktok': return tiktokSync(connection);
    default: throw new Error(`${connection.adapter} 不是官方数据同步连接器`);
  }
}
