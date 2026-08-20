import type { ConnectionAdapter, SyncResource } from '../types.js';

export interface ConnectorDefinition {
  adapter: ConnectionAdapter;
  name: string;
  resources: SyncResource[];
  platforms: string[];
  requiredConfig: string[];
  requiredSecrets: string[];
  notes: string;
}

export const connectorDefinitions: ConnectorDefinition[] = [
  {
    adapter: 'shopify', name: 'Shopify GraphQL Admin API',
    resources: ['products', 'orders', 'inventory'], platforms: ['shopify'],
    requiredConfig: ['shop'], requiredSecrets: ['accessToken 或 clientId + clientSecret'],
    notes: '后台同步应使用 offline access token；公共应用需处理令牌轮换。',
  },
  {
    adapter: 'amazon_sp_api', name: 'Amazon Selling Partner API',
    resources: ['products', 'orders', 'inventory'], platforms: ['amazon'],
    requiredConfig: ['sellerId', 'marketplaceId', 'endpoint'],
    requiredSecrets: ['refreshToken', 'clientId', 'clientSecret'],
    notes: '订单 PII 和部分受限操作需要 RDT 及额外角色审核。',
  },
  {
    adapter: 'ebay', name: 'eBay Buy/Sell APIs',
    resources: ['products', 'orders', 'inventory'], platforms: ['ebay'],
    requiredConfig: ['mode'], requiredSecrets: ['accessToken，或 OAuth client/refresh 凭据'],
    notes: '卖家库存/订单需要 authorization-code 用户令牌；Browse 公开搜索可用应用令牌。',
  },
  {
    adapter: 'walmart', name: 'Walmart Marketplace API',
    resources: ['products', 'orders', 'inventory', 'returns'], platforms: ['walmart'],
    requiredConfig: ['market；App Store 模式另需 authorizeUrl'], requiredSecrets: ['clientId', 'clientSecret'],
    notes: '卖家可用 client credentials；解决方案商应通过 Walmart App Store OAuth 2.0 获得卖家授权。',
  },
  {
    adapter: 'aliexpress', name: 'AliExpress Open Platform',
    resources: ['products', 'orders'], platforms: ['aliexpress'],
    requiredConfig: ['baseUrl', 'productMethod/orderMethod'], requiredSecrets: ['appKey', 'appSecret', 'accessToken'],
    notes: '方法名和响应结构取决于获批的 AliExpress 业务包，可在连接配置中声明。',
  },
  {
    adapter: 'google_merchant', name: 'Google Merchant API',
    resources: ['products'], platforms: ['google'],
    requiredConfig: ['accountId'], requiredSecrets: ['accessToken 或 Google OAuth refresh 凭据'],
    notes: '读取 Merchant Center 商品、状态与属性；不提供竞品交易数据。',
  },
  {
    adapter: 'youtube', name: 'YouTube Data API',
    resources: ['content', 'analytics'], platforms: ['youtube'],
    requiredConfig: ['channelId'], requiredSecrets: ['apiKey 或 OAuth accessToken'],
    notes: '公开频道可用 API key；私有数据、评论管理和上传需要 OAuth。',
  },
  {
    adapter: 'meta', name: 'Meta Graph API',
    resources: ['content', 'analytics'], platforms: ['facebook', 'instagram'],
    requiredConfig: ['pageId 或 instagramUserId'], requiredSecrets: ['accessToken'],
    notes: '字段和消息能力取决于 App Review、Page/Professional Account 授权。',
  },
  {
    adapter: 'tiktok', name: 'TikTok API',
    resources: ['content', 'analytics'], platforms: ['tiktok'],
    requiredConfig: [], requiredSecrets: ['accessToken'],
    notes: '视频列表和指标需要用户授权；公开发布另需 video.publish 审核。',
  },
  {
    adapter: 'postiz', name: 'Postiz Public API',
    resources: [], platforms: ['facebook', 'instagram', 'tiktok', 'youtube', 'google'],
    requiredConfig: ['baseUrl', 'integrationId'], requiredSecrets: ['apiKey'],
    notes: '作为独立 AGPL 服务承接多社媒 OAuth、发布和分析。',
  },
  {
    adapter: 'webhook', name: '企业 Webhook',
    resources: [], platforms: ['*'], requiredConfig: ['url'], requiredSecrets: [],
    notes: '向企业现有集成网关发送标准化发布事件。',
  },
  {
    adapter: 'mock', name: '演练连接',
    resources: [], platforms: ['*'], requiredConfig: [], requiredSecrets: [],
    notes: '仅用于演示和自动化测试，不访问外部平台。',
  },
];

export function connectorDefinition(adapter: ConnectionAdapter): ConnectorDefinition {
  const definition = connectorDefinitions.find((item) => item.adapter === adapter);
  if (!definition) throw new Error(`未知连接器: ${adapter}`);
  return definition;
}
