export const platformIds = [
  'amazon',
  'ebay',
  'walmart',
  'aliexpress',
  'shopify',
  'facebook',
  'instagram',
  'tiktok',
  'google',
  'youtube',
  'generic',
] as const;

export type PlatformId = (typeof platformIds)[number];
export const acquisitionChannels = [
  'amazon',
  'facebook',
  'ebay',
  'instagram',
  'walmart',
  'tiktok',
  'aliexpress',
  'google',
  'shopify',
  'youtube',
] as const;
export type AcquisitionChannel = (typeof acquisitionChannels)[number];
export type ChannelEntityType = 'product' | 'post' | 'video' | 'profile' | 'page' | 'search_result';
export type Ownership = 'own' | 'competitor';
export const collectorEngines = ['crawlee-cheerio', 'crawlee-playwright'] as const;
export type CollectorEngine = (typeof collectorEngines)[number];
export type RobotsPolicy = 'fail_closed' | 'operator_recorded';
export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'needs_auth';

export interface MetricInput {
  name: string;
  value: number;
  unit?: string;
  source: 'official_api' | 'public_page' | 'import' | 'estimated';
  confidence: number;
  observedAt: string;
}

export interface ProductSnapshot {
  platform: PlatformId;
  externalId?: string;
  url: string;
  ownership: Ownership;
  title: string;
  brand?: string;
  description?: string;
  currency?: string;
  price?: number;
  availability?: string;
  imageUrl?: string;
  raw: Record<string, unknown>;
  metrics: MetricInput[];
  observedAt: string;
}

export interface ChannelDiscoveryItem {
  channel: AcquisitionChannel;
  entityType: ChannelEntityType;
  channelSubtype?: string;
  url: string;
  title?: string;
  brand?: string;
  externalId?: string;
  imageUrl?: string;
  raw: Record<string, unknown>;
}

export interface ChannelDiscoveryResult {
  channel: AcquisitionChannel;
  entryUrl: string;
  items: ChannelDiscoveryItem[];
  observedAt: string;
  parserVersion: string;
}

export interface PublishPayload {
  platform: PlatformId;
  content: string;
  mediaUrls: string[];
  scheduledAt: string;
  mode: 'now' | 'schedule' | 'draft';
  dryRun: boolean;
  connectionId?: string;
}

export const connectionAdapters = [
  'mock',
  'postiz',
  'webhook',
  'shopify',
  'amazon_sp_api',
  'ebay',
  'walmart',
  'aliexpress',
  'google_merchant',
  'youtube',
  'meta',
  'tiktok',
] as const;
export type ConnectionAdapter = (typeof connectionAdapters)[number];

export const syncResources = [
  'products',
  'orders',
  'inventory',
  'returns',
  'content',
  'analytics',
] as const;
export type SyncResource = (typeof syncResources)[number];

export interface ConnectionRecord {
  id: string;
  tenantId: string;
  platform: PlatformId;
  adapter: ConnectionAdapter;
  displayName: string;
  status: 'configured' | 'ready' | 'needs_auth' | 'error';
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface SecretConnectionRecord extends ConnectionRecord {
  secrets: Record<string, string>;
}

export interface PublishResult {
  externalId: string;
  releaseUrl?: string;
  raw?: unknown;
}

export interface PlatformRecordInput {
  resourceType: SyncResource;
  externalId: string;
  occurredAt?: string;
  summary: Record<string, unknown>;
  raw: Record<string, unknown>;
}

export interface ConnectorSyncOutput {
  products: ProductSnapshot[];
  records: PlatformRecordInput[];
  cursor?: Record<string, unknown>;
  secretUpdates?: Record<string, string>;
  account?: Record<string, unknown>;
}

export interface SupportAnswer {
  text: string;
  confidence: number;
  handoff: boolean;
  citations: Array<{ id: string; title: string }>;
  provider: 'faq' | 'openai';
}
