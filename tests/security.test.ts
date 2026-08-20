import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSafeTargetUrl, decryptJson, encryptJson } from '../src/security.js';

test('connection secrets round-trip through authenticated encryption', () => {
  const encrypted = encryptJson({ apiKey: 'secret-value' });
  assert.notEqual(encrypted, 'secret-value');
  assert.deepEqual(decryptJson(encrypted), { apiKey: 'secret-value' });
});

test('collector rejects cleartext and private targets', async () => {
  await assert.rejects(() => assertSafeTargetUrl('http://example.com/product'), /HTTPS/);
  await assert.rejects(() => assertSafeTargetUrl('https://127.0.0.1/product'), /内网/);
});
