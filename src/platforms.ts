import type { PlatformId } from './types.js';

export interface PlatformDefinition {
  id: PlatformId;
  name: string;
  group: 'marketplace' | 'social' | 'commerce' | 'search';
  publicCollection: boolean;
  ownAccountData: string[];
  competitorData: string[];
  publishing: string;
  customerService: string;
  auth: string[];
  notes: string;
}

export const platforms: PlatformDefinition[] = [
  {
    id: 'amazon', name: 'Amazon', group: 'marketplace', publicCollection: true,
    ownAccountData: ['catalog', 'listing', 'price', 'inventory', 'orders', 'sales', 'returns', 'sales rank'],
    competitorData: ['public product detail', 'price', 'availability', 'rating', 'review count', 'sales rank when exposed'],
    publishing: 'SP-API Listings / Feeds', customerService: 'SP-API messaging and case workflows where approved',
    auth: ['Amazon developer app', 'LWA client ID/secret', 'refresh token', 'seller/marketplace IDs'],
    notes: 'Competitor purchase volume is not an official public field; only displayed signals or clearly labelled estimates are stored.',
  },
  {
    id: 'ebay', name: 'eBay', group: 'marketplace', publicCollection: true,
    ownAccountData: ['inventory', 'offers', 'orders', 'sales', 'traffic analytics'],
    competitorData: ['Browse API product detail', 'price', 'condition', 'seller', 'availability'],
    publishing: 'Sell Inventory API', customerService: 'Sell communication/notification APIs where available',
    auth: ['eBay developer app', 'client ID/secret', 'OAuth user consent'],
    notes: 'Browse data uses an app token; private seller data requires user OAuth.',
  },
  {
    id: 'walmart', name: 'Walmart', group: 'marketplace', publicCollection: true,
    ownAccountData: ['items', 'inventory', 'orders', 'pricing', 'returns', 'reports', 'item performance'],
    competitorData: ['public product detail', 'price', 'availability', 'rating', 'review count'],
    publishing: 'Marketplace Items / Feeds APIs', customerService: 'Order and return workflows',
    auth: ['Approved Walmart seller/solution provider', 'OAuth client ID/secret and scopes'],
    notes: 'Official Marketplace APIs expose authorized seller data, not another seller’s order volume.',
  },
  {
    id: 'aliexpress', name: 'AliExpress', group: 'marketplace', publicCollection: true,
    ownAccountData: ['products', 'orders', 'fulfillment', 'logistics'],
    competitorData: ['public product detail', 'price', 'displayed sold count', 'rating', 'review count'],
    publishing: 'AliExpress Open Platform product APIs', customerService: 'Open Platform capabilities subject to app scopes',
    auth: ['AliExpress developer app', 'app key/secret', 'seller authorization'],
    notes: 'Displayed sold counts can be observed; hidden transaction data is never bypassed.',
  },
  {
    id: 'shopify', name: 'Shopify', group: 'commerce', publicCollection: true,
    ownAccountData: ['products', 'variants', 'inventory', 'orders', 'customers', 'fulfillment'],
    competitorData: ['public storefront product detail', 'price', 'variants', 'availability'],
    publishing: 'GraphQL Admin API', customerService: 'Chatwoot Shopify integration plus webhooks',
    auth: ['Shopify Partner app', 'OAuth client ID/secret', 'merchant install'],
    notes: 'New public apps use GraphQL Admin API; competitor order volume is private.',
  },
  {
    id: 'facebook', name: 'Facebook', group: 'social', publicCollection: true,
    ownAccountData: ['Page posts', 'comments', 'engagement', 'insights', 'messages with approval'],
    competitorData: ['permitted public Page/post fields'], publishing: 'Postiz or Meta Pages API',
    customerService: 'Chatwoot Facebook inbox / Messenger Platform',
    auth: ['Meta Business app', 'Facebook Login', 'Page access token', 'App Review permissions'],
    notes: 'Personal profiles and private groups are outside scope.',
  },
  {
    id: 'instagram', name: 'Instagram', group: 'social', publicCollection: true,
    ownAccountData: ['media', 'comments', 'mentions', 'insights', 'messages with approval'],
    competitorData: ['permitted public professional-account metadata'], publishing: 'Postiz or Instagram Content Publishing API',
    customerService: 'Chatwoot Instagram inbox',
    auth: ['Meta Business app', 'Professional Instagram account', 'linked Facebook Page', 'App Review permissions'],
    notes: 'Consumer accounts cannot use the professional publishing API.',
  },
  {
    id: 'tiktok', name: 'TikTok / TikTok Shop', group: 'social', publicCollection: true,
    ownAccountData: ['authorized profile/media analytics', 'Shop catalog/orders when Shop app approved'],
    competitorData: ['permitted public video/product detail and engagement'], publishing: 'Postiz or TikTok Content Posting API',
    customerService: 'TikTok Shop/Business messaging subject to partner approval',
    auth: ['TikTok developer app', 'Content Posting product', 'OAuth scopes', 'audit for public posting'],
    notes: 'Unaudited Content Posting clients are restricted to private visibility.',
  },
  {
    id: 'google', name: 'Google Merchant / Business', group: 'search', publicCollection: false,
    ownAccountData: ['Merchant products', 'product status', 'Business Profile content and analytics'],
    competitorData: ['search-visible fields only through permitted sources'], publishing: 'Merchant API and Postiz Google Business Profile',
    customerService: 'Business Profile reviews where API access permits',
    auth: ['Google Cloud project', 'OAuth consent screen', 'Merchant/Business scopes and account IDs'],
    notes: 'Merchant API is for the authorized merchant catalog, not competitor transactions.',
  },
  {
    id: 'youtube', name: 'YouTube', group: 'social', publicCollection: true,
    ownAccountData: ['videos', 'comments', 'statistics', 'channel analytics with OAuth'],
    competitorData: ['public video/channel statistics'], publishing: 'Postiz or YouTube Data API videos.insert',
    customerService: 'Comment triage and replies with OAuth',
    auth: ['Google Cloud project', 'YouTube Data API', 'OAuth consent', 'audit for public uploads'],
    notes: 'Unverified API projects upload videos as private until audit.',
  },
];

export function getPlatform(id: PlatformId): PlatformDefinition | undefined {
  return platforms.find((platform) => platform.id === id);
}
