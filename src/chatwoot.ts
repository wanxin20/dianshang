import { safeFetch } from './security.js';

export interface ChatwootIncomingMessage {
  conversationId: string;
  accountId: string;
  content: string;
  contactName: string;
  messageId?: string;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((value) => typeof value === 'string' && value.trim()) as string | undefined;
}

export function parseChatwootWebhook(payload: unknown): ChatwootIncomingMessage | undefined {
  const body = record(payload);
  if (body.event !== 'message_created' || !['incoming', 0].includes(body.message_type as string | number)) return undefined;
  const conversation = record(body.conversation);
  const meta = record(conversation.meta);
  const sender = record(meta.sender);
  const account = record(body.account);
  const content = firstString(body.content);
  const conversationId = conversation.id ?? body.conversation_id;
  const accountId = account.id ?? body.account_id ?? process.env.CHATWOOT_ACCOUNT_ID;
  if (!content || conversationId === undefined || accountId === undefined) return undefined;
  return {
    conversationId: String(conversationId),
    accountId: String(accountId),
    content,
    contactName: firstString(sender.name, sender.email, 'Chatwoot 访客') as string,
    messageId: body.id === undefined ? undefined : String(body.id),
  };
}

export async function sendChatwootReply(message: ChatwootIncomingMessage, content: string): Promise<void> {
  const baseUrl = process.env.CHATWOOT_BASE_URL;
  const token = process.env.CHATWOOT_API_ACCESS_TOKEN;
  if (!baseUrl || !token) return;
  const response = await safeFetch(
    `${baseUrl.replace(/\/+$/, '')}/api/v1/accounts/${encodeURIComponent(message.accountId)}/conversations/${encodeURIComponent(message.conversationId)}/messages`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', api_access_token: token },
      body: JSON.stringify({ content, message_type: 'outgoing', private: false }),
      signal: AbortSignal.timeout(30_000),
    },
    { integration: true },
  );
  if (!response.ok) throw new Error(`Chatwoot 回复失败 ${response.status}: ${(await response.text()).slice(0, 1000)}`);
}
