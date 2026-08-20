import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from 'cheerio';
import { detectPlatform, extractProduct, parseHumanCount } from '../src/collectors/product-parser.js';
import { extractChannelLinks } from '../src/collectors/channel-discovery.js';
import { channelRegistry } from '../src/collectors/channel-registry.js';
import { isErrorPageTitle, robotsPathAllowed } from '../src/collectors/public-page.js';

test('parseHumanCount parses western and Chinese compact counts', () => {
  assert.equal(parseHumanCount('1.2K+'), 1200);
  assert.equal(parseHumanCount('3万'), 30000);
  assert.equal(parseHumanCount('2,381'), 2381);
});

test('detectPlatform recognizes supported marketplaces', () => {
  assert.equal(detectPlatform('https://www.amazon.com/dp/B012345678'), 'amazon');
  assert.equal(detectPlatform('https://demo.myshopify.com/products/mug'), 'shopify');
  assert.equal(detectPlatform('https://example.com/products/mug'), 'generic');
});

test('channel registry contains exactly the ten configured channels', () => {
  assert.deepEqual(Object.keys(channelRegistry), ['amazon', 'facebook', 'ebay', 'instagram', 'walmart', 'tiktok', 'aliexpress', 'google', 'shopify', 'youtube']);
});

test('channel discovery extracts and deduplicates representative entities for all ten channels', () => {
  const fixtures = [
    ['amazon', 'https://www.amazon.com/s?k=skyworth', '/dp/B07T1DVBXG', 'product'],
    ['facebook', 'https://www.facebook.com/SkyworthGlobal', '/SkyworthGlobal/posts/123', 'post'],
    ['ebay', 'https://www.ebay.com/b/Skyworth-TVs/11071', '/itm/226909188241', 'product'],
    ['instagram', 'https://www.instagram.com/skyworthna/', '/skyworthna/p/ABC_123/', 'post'],
    ['walmart', 'https://www.walmart.com/browse/tv/skyworth', '/ip/Skyworth-TV/5971945755', 'product'],
    ['tiktok', 'https://www.tiktok.com/@skyworth', '/@skyworth/video/1234567890', 'video'],
    ['aliexpress', 'https://www.aliexpress.com/wholesale?SearchText=skyworth', '/item/100500123456.html', 'product'],
    ['google', 'https://www.google.com/search?q=skyworth', 'https://www.skyworthusa.com/products/c1', 'search_result'],
    ['shopify', 'https://www.skyworthusa.com/collections/all', '/products/c1-canvas-art-tv', 'product'],
    ['youtube', 'https://www.youtube.com/@SKYWORTHGLOBAL', '/watch?v=AbC_123', 'video'],
  ] as const;
  for (const [channel, entry, href, entityType] of fixtures) {
    const $ = load(`<a href="${href}">SKYWORTH item</a><a href="${href}">duplicate</a>`);
    const items = extractChannelLinks($, entry, channel, 'SKYWORTH', 20);
    assert.equal(items.length, 1, channel);
    assert.equal(items[0]?.entityType, entityType, channel);
  }
});

test('extractProduct reads JSON-LD and displayed sales metrics', () => {
  const $ = load(`<!doctype html><html><head>
    <script type="application/ld+json">{
      "@context":"https://schema.org","@type":"Product","sku":"MUG-1","name":"Travel Mug",
      "brand":{"@type":"Brand","name":"NorthPeak"},
      "offers":{"@type":"Offer","price":"29.99","priceCurrency":"USD","availability":"https://schema.org/InStock"},
      "aggregateRating":{"ratingValue":"4.7","reviewCount":"2381"}
    }</script></head><body><h1>Fallback</h1><p>1.2K+ bought in the past month</p></body></html>`);
  const product = extractProduct($, 'https://www.amazon.com/dp/B012345678', 'competitor');
  assert.equal(product.platform, 'amazon');
  assert.equal(product.externalId, 'MUG-1');
  assert.equal(product.title, 'Travel Mug');
  assert.equal(product.price, 29.99);
  assert.equal(product.metrics.find((metric) => metric.name === 'review_count')?.value, 2381);
  assert.equal(product.metrics.find((metric) => metric.name === 'bought_past_month')?.value, 1200);
});

test('extractProduct falls back to common commerce CSS and product tables', () => {
  const $ = load(`<!doctype html><html><body>
    <h1>A Light in the Attic</h1><p class="price_color">£51.77</p>
    <p class="availability">In stock</p>
    <table><tr><th>UPC</th><td>a897fe39b1053632</td></tr></table>
    <div class="thumbnail"><img src="/media/cache/book.jpg"></div>
  </body></html>`);
  const product = extractProduct($, 'https://books.toscrape.com/catalogue/a-light-in-the-attic_1000/index.html', 'competitor');
  assert.equal(product.externalId, 'a897fe39b1053632');
  assert.equal(product.title, 'A Light in the Attic');
  assert.equal(product.price, 51.77);
  assert.equal(product.currency, 'GBP');
  assert.equal(product.availability, 'in stock');
});

test('robots parser honors allow precedence and wildcard rules', () => {
  const robots = `User-agent: *\nAllow: /products/\nDisallow: /checkout\nDisallow: /collections/*sort_by*`;
  assert.equal(robotsPathAllowed(robots, '/products/demo'), true);
  assert.equal(robotsPathAllowed(robots, '/checkout'), false);
  assert.equal(robotsPathAllowed(robots, '/collections/all?sort_by=price'), false);
});

test('robots parser handles consecutive user agents and specific groups', () => {
  const robots = `User-agent: *\nUser-agent: Yandex\nDisallow: /search\n\nUser-agent: CommercePilotBot\nAllow: /search/about\nDisallow: /private`;
  assert.equal(robotsPathAllowed(robots, '/search?q=tv', 'CommercePilotBot/1.0'), true);
  assert.equal(robotsPathAllowed(robots, '/private', 'CommercePilotBot/1.0'), false);
  assert.equal(robotsPathAllowed(robots, '/search?q=tv', 'AnotherBot/1.0'), false);
});

test('error and bot-check pages are rejected by title quality gate', () => {
  assert.equal(isErrorPageTitle('Error Page | eBay'), true);
  assert.equal(isErrorPageTitle('Access Denied'), true);
  assert.equal(isErrorPageTitle('SKYWORTH 24-inch Portable TV'), false);
});
