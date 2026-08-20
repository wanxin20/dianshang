import assert from 'node:assert/strict';
import test from 'node:test';
import { browserCdpUrl, browserChannel, probeCdp } from '../src/collectors/browser-page.js';
import { resolveCollectorEngine, resolveRobotsPolicy } from '../src/collectors/engine.js';
import { isChallengePage, isErrorPageTitle } from '../src/collectors/public-page.js';

test('JS-heavy operator channels default to headed Playwright', () => {
  assert.equal(resolveCollectorEngine('amazon', 'operator_controlled'), 'crawlee-playwright');
  assert.equal(resolveCollectorEngine('aliexpress', 'operator_controlled'), 'crawlee-playwright');
  assert.equal(resolveCollectorEngine('shopify', 'operator_controlled'), 'crawlee-cheerio');
  assert.equal(resolveCollectorEngine('amazon', 'owned_site'), 'crawlee-cheerio');
  assert.equal(resolveCollectorEngine('amazon', 'operator_controlled', 'crawlee-cheerio'), 'crawlee-cheerio');
});

test('browser operator mode records robots instead of fail-closed', () => {
  assert.equal(resolveRobotsPolicy('crawlee-playwright', 'operator_controlled'), 'operator_recorded');
  assert.equal(resolveRobotsPolicy('crawlee-cheerio', 'operator_controlled'), 'fail_closed');
  assert.equal(resolveRobotsPolicy('crawlee-playwright', 'owned_site'), 'fail_closed');
});

test('local browser defaults to Edge CDP on 9222', () => {
  assert.equal(browserCdpUrl(), 'http://127.0.0.1:9222');
  assert.equal(browserChannel(), 'msedge');
});

test('CDP probe fails closed when no operator browser is listening', async () => {
  const probe = await probeCdp('http://127.0.0.1:9');
  assert.equal(probe.connected, false);
});

test('challenge pages are distinguished from ordinary error titles', () => {
  assert.equal(isChallengePage('Robot Check', 'https://www.amazon.com/s'), true);
  assert.equal(isChallengePage('Just a moment...', 'https://www.ebay.com/itm/1'), true);
  assert.equal(isChallengePage('SKYWORTH 24-inch Portable TV', 'https://www.amazon.com/dp/B07T1DVBXG'), false);
  assert.equal(isErrorPageTitle('Error Page | eBay'), true);
});
