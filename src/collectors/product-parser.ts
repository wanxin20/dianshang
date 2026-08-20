import type { CheerioAPI } from 'cheerio';
import type { Ownership, PlatformId, ProductSnapshot } from '../types.js';

type JsonObject = Record<string, unknown>;

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[^0-9.,-]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '');
  const parsed = Number.parseFloat(normalized.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseHumanCount(value: string): number | undefined {
  const cleaned = value.trim().replace(/,/g, '').replace(/\+/g, '');
  const match = cleaned.match(/([0-9]+(?:\.[0-9]+)?)\s*([KMBkmb万千]?)/);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const suffix = match[2]?.toLowerCase();
  const multiplier = suffix === 'k' || suffix === '千' ? 1_000 : suffix === 'm' ? 1_000_000 : suffix === 'b' ? 1_000_000_000 : suffix === '万' ? 10_000 : 1;
  return Number.isFinite(amount) ? amount * multiplier : undefined;
}

export function detectPlatform(url: string): PlatformId {
  const host = new URL(url).hostname.toLowerCase();
  if (host.includes('amazon.')) return 'amazon';
  if (host.includes('ebay.')) return 'ebay';
  if (host.includes('walmart.')) return 'walmart';
  if (host.includes('aliexpress.')) return 'aliexpress';
  if (host.includes('shopify.') || host.endsWith('.myshopify.com')) return 'shopify';
  if (host.includes('facebook.')) return 'facebook';
  if (host.includes('instagram.')) return 'instagram';
  if (host.includes('tiktok.')) return 'tiktok';
  if (host.includes('youtube.') || host === 'youtu.be') return 'youtube';
  if (host.includes('google.')) return 'google';
  return 'generic';
}

function flattenJsonLd(value: unknown): JsonObject[] {
  if (Array.isArray(value)) return value.flatMap(flattenJsonLd);
  if (!value || typeof value !== 'object') return [];
  const object = value as JsonObject;
  const graph = Array.isArray(object['@graph']) ? flattenJsonLd(object['@graph']) : [];
  return [object, ...graph];
}

function hasType(object: JsonObject, expected: string): boolean {
  const type = object['@type'];
  return Array.isArray(type) ? type.some((item) => String(item).toLowerCase() === expected.toLowerCase()) : String(type).toLowerCase() === expected.toLowerCase();
}

function extractExternalId(url: string, object: JsonObject): string | undefined {
  const direct = firstText(object.sku, object.productID, object.mpn, object.gtin13, object.gtin12);
  if (direct) return direct;
  const patterns = [
    /\/dp\/([A-Z0-9]{10})/i,
    /\/itm\/(?:[^/]+\/)?(\d+)/i,
    /\/ip\/(?:[^/]+\/)?(\d+)/i,
    /\/item\/(\d+)\.html/i,
    /\/pdp\/[^/?#]+\/(\d+)/i,
    /\/products\/([^/?#]+)/i,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match?.[1]) return match[1];
  }
  return undefined;
}

function meta($: CheerioAPI, key: string): string | undefined {
  return firstText(
    $(`meta[property="${key}"]`).attr('content'),
    $(`meta[name="${key}"]`).attr('content'),
    $(`[itemprop="${key}"]`).attr('content'),
    $(`[itemprop="${key}"]`).first().text(),
  );
}

function tableValue($: CheerioAPI, label: RegExp): string | undefined {
  let found: string | undefined;
  $('tr').each((_index, row) => {
    if (found) return;
    const cells = $(row).find('th,td');
    if (cells.length >= 2 && label.test($(cells[0]).text().trim())) found = firstText($(cells[1]).text());
  });
  return found;
}

function currencyFromText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/\bUSD\b/i.test(value) || value.includes('$')) return 'USD';
  if (/\bGBP\b/i.test(value) || value.includes('£')) return 'GBP';
  if (/\bEUR\b/i.test(value) || value.includes('€')) return 'EUR';
  if (/\bCAD\b/i.test(value) || /CA\$/i.test(value)) return 'CAD';
  return undefined;
}

function brandFromTitle(title: string): string | undefined {
  const brands = ['SKYWORTH', 'TCL', 'Hisense', 'Samsung', 'LG', 'Sony', 'VIZIO', 'onn.', 'onn', 'Supersonic'];
  return brands.find((brand) => new RegExp(`(^|[^A-Za-z0-9])${brand.replace('.', '\\.')}(?=[^A-Za-z0-9]|$)`, 'i').test(title));
}

export function extractProduct($: CheerioAPI, url: string, ownership: Ownership, explicitPlatform?: PlatformId): ProductSnapshot {
  const jsonLdObjects: JsonObject[] = [];
  $('script[type="application/ld+json"]').each((_index, element) => {
    const text = $(element).text();
    try { jsonLdObjects.push(...flattenJsonLd(JSON.parse(text))); } catch { /* malformed vendor JSON-LD */ }
  });
  const product = jsonLdObjects.find((object) => hasType(object, 'Product')) ?? {};
  const offersValue = product.offers;
  const offers = Array.isArray(offersValue) ? (offersValue[0] as JsonObject | undefined) : (offersValue as JsonObject | undefined);
  const aggregate = product.aggregateRating && typeof product.aggregateRating === 'object' ? product.aggregateRating as JsonObject : undefined;
  const brandObject = product.brand && typeof product.brand === 'object' ? product.brand as JsonObject : undefined;
  const imageValue = product.image;
  const imageUrl = Array.isArray(imageValue) ? firstText(imageValue[0]) : typeof imageValue === 'object' && imageValue ? firstText((imageValue as JsonObject).url) : firstText(imageValue);
  const cssPriceText = firstText(
    $('.price_color').first().text(),
    $('[data-product-price]').first().text(),
    $('.price-item--regular').first().text(),
    $('.product__price').first().text(),
    $('.price .money').first().text(),
  );
  const title = firstText(product.name, meta($, 'og:title'), $('h1').first().text(), $('title').text()) ?? '未命名商品';
  const description = firstText(product.description, meta($, 'og:description'), meta($, 'description'));
  const price = toNumber(firstText(offers?.price, offers?.lowPrice, meta($, 'product:price:amount'), meta($, 'price'), cssPriceText));
  const currency = firstText(offers?.priceCurrency, meta($, 'product:price:currency'), meta($, 'priceCurrency'), currencyFromText(cssPriceText));
  const availabilityRaw = firstText(
    offers?.availability,
    meta($, 'availability'),
    $('.availability').first().text(),
    $('.product-form__inventory').first().text(),
    $('[data-product-inventory]').first().text(),
  );
  const availability = availabilityRaw?.split('/').pop()?.toLowerCase();
  const observedAt = new Date().toISOString();
  const metrics: ProductSnapshot['metrics'] = [];
  const rating = toNumber(aggregate?.ratingValue);
  const reviewCount = toNumber(firstText(aggregate?.reviewCount, aggregate?.ratingCount));
  if (rating !== undefined) metrics.push({ name: 'rating', value: rating, unit: 'stars', source: 'public_page', confidence: 0.98, observedAt });
  if (reviewCount !== undefined) metrics.push({ name: 'review_count', value: reviewCount, unit: 'reviews', source: 'public_page', confidence: 0.98, observedAt });

  const visibleText = $('body').text().replace(/\s+/g, ' ').slice(0, 300_000);
  const countPatterns: Array<{ name: string; regex: RegExp; unit: string }> = [
    { name: 'bought_past_month', regex: /([\d,.]+\s*[KMBkmb]?)\+?\s+(?:bought|purchased)\s+in\s+(?:the\s+)?past\s+month/i, unit: 'displayed_count' },
    { name: 'displayed_sold_count', regex: /([\d,.]+\s*[KMBkmb]?)\+?\s+(?:sold|orders?)/i, unit: 'items' },
    { name: 'displayed_sold_count', regex: /(?:已售|销量|成交)\s*([\d,.]+\s*[万千]?\+?)/i, unit: 'items' },
  ];
  for (const pattern of countPatterns) {
    const match = visibleText.match(pattern.regex);
    const value = match?.[1] ? parseHumanCount(match[1]) : undefined;
    if (value !== undefined && !metrics.some((metric) => metric.name === pattern.name)) {
      metrics.push({ name: pattern.name, value, unit: pattern.unit, source: 'public_page', confidence: 0.9, observedAt });
    }
  }

  return {
    platform: explicitPlatform && explicitPlatform !== 'generic' ? explicitPlatform : detectPlatform(url),
    externalId: extractExternalId(url, product) ?? tableValue($, /^(UPC|SKU|Product ID|ASIN)$/i),
    url,
    ownership,
    title,
    brand: firstText(brandObject?.name, product.brand, meta($, 'brand'), brandFromTitle(title)),
    description,
    currency,
    price,
    availability,
    imageUrl: imageUrl ?? meta($, 'og:image') ?? firstText($('.product__media img, .product-gallery img, .thumbnail img').first().attr('src')),
    raw: { jsonLd: product, parser: 'json-ld+visible-page-v2' },
    metrics,
    observedAt,
  };
}
