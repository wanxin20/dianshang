import type { AcquisitionChannel, ChannelEntityType } from '../types.js';

export interface ChannelDefinition {
  id: AcquisitionChannel;
  label: string;
  entityTypes: ChannelEntityType[];
  hosts: RegExp[];
  itemPatterns: Array<{ entityType: ChannelEntityType; subtype?: string; pattern: RegExp }>;
  defaultEntries: string[];
  preferredEngine: 'crawlee-cheerio' | 'crawlee-playwright';
}

export const channelRegistry: Record<AcquisitionChannel, ChannelDefinition> = {
  amazon: {
    id: 'amazon', label: 'Amazon', entityTypes: ['product'], hosts: [/(^|\.)amazon\.[a-z.]+$/i],
    itemPatterns: [{ entityType: 'product', pattern: /\/dp\/[A-Z0-9]{10}(?:[/?#]|$)/i }],
    defaultEntries: ['https://www.amazon.com/s?k=SKYWORTH+TV'],
    preferredEngine: 'crawlee-playwright',
  },
  facebook: {
    id: 'facebook', label: 'Facebook', entityTypes: ['page', 'post', 'video'], hosts: [/(^|\.)facebook\.com$/i, /(^|\.)fb\.watch$/i],
    itemPatterns: [
      { entityType: 'post', subtype: 'post', pattern: /\/(?:posts|permalink\.php|story\.php)\b/i },
      { entityType: 'video', subtype: 'video', pattern: /\/(?:watch|videos|reel)\b/i },
      { entityType: 'page', subtype: 'page', pattern: /^https:\/\/(?:www\.)?facebook\.com\/[A-Za-z0-9._-]+\/?(?:\?.*)?$/i },
    ],
    defaultEntries: ['https://www.facebook.com/SkyworthGlobal'],
    preferredEngine: 'crawlee-playwright',
  },
  ebay: {
    id: 'ebay', label: 'eBay', entityTypes: ['product'], hosts: [/(^|\.)ebay\.[a-z.]+$/i],
    itemPatterns: [{ entityType: 'product', pattern: /\/itm\/(?:[^/?#]+\/)?\d+(?:[/?#]|$)/i }],
    defaultEntries: ['https://www.ebay.com/b/Skyworth-TVs/11071/bn_864381'],
    preferredEngine: 'crawlee-playwright',
  },
  instagram: {
    id: 'instagram', label: 'Instagram', entityTypes: ['profile', 'post', 'video'], hosts: [/(^|\.)instagram\.com$/i],
    itemPatterns: [
      { entityType: 'post', subtype: 'post', pattern: /\/p\/[A-Za-z0-9_-]+/i },
      { entityType: 'video', subtype: 'reel', pattern: /\/(?:reel|tv)\/[A-Za-z0-9_-]+/i },
      { entityType: 'profile', subtype: 'profile', pattern: /^https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]+\/?(?:\?.*)?$/i },
    ],
    defaultEntries: ['https://www.instagram.com/skyworthna/'],
    preferredEngine: 'crawlee-playwright',
  },
  walmart: {
    id: 'walmart', label: 'Walmart', entityTypes: ['product'], hosts: [/(^|\.)walmart\.[a-z.]+$/i],
    itemPatterns: [{ entityType: 'product', pattern: /\/ip\/(?:[^/?#]+\/)?\d+(?:[/?#]|$)/i }],
    defaultEntries: ['https://www.walmart.com/browse/electronics/smart-tvs/skyworth/3944_1060825_1236349/YnJhbmQ6U2t5d29ydGgie'],
    preferredEngine: 'crawlee-cheerio',
  },
  tiktok: {
    id: 'tiktok', label: 'TikTok', entityTypes: ['product', 'profile', 'video'], hosts: [/(^|\.)tiktok\.com$/i],
    itemPatterns: [
      { entityType: 'product', subtype: 'shop_product', pattern: /\/view\/product\/\d+/i },
      { entityType: 'product', subtype: 'shop_product', pattern: /\/product\/[A-Za-z0-9_-]+/i },
      { entityType: 'product', subtype: 'shop_product', pattern: /\/pdp\/[^/?#]+\/\d+/i },
      { entityType: 'video', subtype: 'video', pattern: /\/@[^/]+\/video\/\d+/i },
      { entityType: 'profile', subtype: 'profile', pattern: /\/@[A-Za-z0-9._-]+\/?(?:\?.*)?$/i },
    ],
    defaultEntries: ['https://shop.tiktok.com/us/k/skyworth-official-store'],
    preferredEngine: 'crawlee-cheerio',
  },
  aliexpress: {
    id: 'aliexpress', label: 'AliExpress', entityTypes: ['product'], hosts: [/(^|\.)aliexpress\.[a-z.]+$/i],
    itemPatterns: [{ entityType: 'product', pattern: /\/item\/\d+\.html/i }],
    defaultEntries: ['https://www.aliexpress.com/wholesale?SearchText=SKYWORTH+TV'],
    preferredEngine: 'crawlee-playwright',
  },
  google: {
    id: 'google', label: 'Google', entityTypes: ['search_result'], hosts: [/(^|\.)google\.[a-z.]+$/i],
    itemPatterns: [{ entityType: 'search_result', subtype: 'organic', pattern: /^https:\/\/(?![^/]*google\.)/i }],
    defaultEntries: ['https://www.google.com/search?q=SKYWORTH+TV'],
    preferredEngine: 'crawlee-playwright',
  },
  shopify: {
    id: 'shopify', label: 'Shopify 独立站', entityTypes: ['product'], hosts: [/(^|\.)myshopify\.com$/i, /.+/],
    itemPatterns: [{ entityType: 'product', pattern: /\/products\/[^/?#]+/i }],
    defaultEntries: ['https://www.skyworthusa.com/collections/all'],
    preferredEngine: 'crawlee-cheerio',
  },
  youtube: {
    id: 'youtube', label: 'YouTube', entityTypes: ['profile', 'video'], hosts: [/(^|\.)youtube\.com$/i, /^youtu\.be$/i],
    itemPatterns: [
      { entityType: 'video', subtype: 'video', pattern: /(?:\/watch\?[^#]*v=|\/shorts\/|youtu\.be\/)[A-Za-z0-9_-]+/i },
      { entityType: 'profile', subtype: 'channel', pattern: /\/(?:@|channel\/|c\/|user\/)[A-Za-z0-9._-]+/i },
    ],
    defaultEntries: ['https://www.youtube.com/@SKYWORTHGLOBAL'],
    preferredEngine: 'crawlee-cheerio',
  },
};

export function channelDefinition(channel: AcquisitionChannel): ChannelDefinition {
  return channelRegistry[channel];
}

export function identifyChannelItem(channel: AcquisitionChannel, url: string) {
  return channelRegistry[channel].itemPatterns.find((candidate) => candidate.pattern.test(url));
}
