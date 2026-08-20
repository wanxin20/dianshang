import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatwootWebhook } from '../src/chatwoot.js';

test('Chatwoot parser accepts incoming customer messages only', () => {
  const parsed = parseChatwootWebhook({
    event: 'message_created', message_type: 'incoming', id: 99, content: '多久能送达？',
    account: { id: 1 }, conversation: { id: 22, meta: { sender: { name: 'Alex' } } },
  });
  assert.deepEqual(parsed, { conversationId: '22', accountId: '1', content: '多久能送达？', contactName: 'Alex', messageId: '99' });
  assert.equal(parseChatwootWebhook({ event: 'message_created', message_type: 'outgoing', content: 'ignore' }), undefined);
});
