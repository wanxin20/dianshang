import OpenAI from 'openai';
import { z } from 'zod';
import type { KnowledgeDocument } from './repository.js';
import type { CommerceRepository } from './repository.js';
import type { SupportAnswer } from './types.js';

const modelAnswerSchema = z.object({
  answer: z.string().min(1).max(4000),
  confidence: z.number().min(0).max(1),
  handoff: z.boolean(),
  citationIds: z.array(z.string()).max(6),
});

const escalationPattern = /退款|退货申请|索赔|投诉|差评|律师|法律|chargeback|refund request|complaint|legal|威胁|人身|受伤|过敏/i;

function questionTerms(question: string): string[] {
  const normalized = question.toLowerCase().replace(/\s+/g, ' ').trim();
  const terms = new Set<string>();
  for (const word of normalized.match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) terms.add(word);
  const chineseRuns = normalized.match(/[\u3400-\u9fff]+/g) ?? [];
  for (const run of chineseRuns) {
    for (let i = 0; i < run.length - 1; i += 1) terms.add(run.slice(i, i + 2));
  }
  const synonyms: Array<[RegExp, string[]]> = [
    [/杯子|水杯|保温杯|tumbler|mug/, ['保温杯', '随行杯']],
    [/洗碗机|清洗|水洗/, ['手洗', '清洗']],
    [/物流|多久|送达|配送/, ['物流', '配送', '工作日']],
    [/退款|退货|换货/, ['退款', '退货', '退换货']],
    [/保温|保冷|温度/, ['保温', '保冷', '小时']],
    [/微波炉|加热/, ['微波炉', '加热']],
  ];
  for (const [pattern, values] of synonyms) if (pattern.test(normalized)) values.forEach((value) => terms.add(value));
  return [...terms];
}

function rankDocuments(question: string, documents: KnowledgeDocument[]): Array<{ document: KnowledgeDocument; score: number }> {
  const terms = questionTerms(question);
  return documents.map((document) => {
    const title = document.title.toLowerCase();
    const body = `${document.title} ${document.content} ${document.tags.join(' ')}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 4;
      if (body.includes(term)) score += term.length >= 3 ? 2 : 1;
    }
    return { document, score };
  }).sort((a, b) => b.score - a.score || b.document.updatedAt.localeCompare(a.document.updatedAt));
}

function faqAnswer(question: string, ranked: Array<{ document: KnowledgeDocument; score: number }>): SupportAnswer {
  const best = ranked[0];
  if (!best || best.score <= 0) {
    return {
      text: '现有知识库里没有足够信息回答这个问题，我已经转交人工客服处理。',
      confidence: 0.15,
      handoff: true,
      citations: [],
      provider: 'faq',
    };
  }
  const confidence = Math.min(0.94, 0.5 + best.score * 0.04);
  return {
    text: best.document.content,
    confidence,
    handoff: escalationPattern.test(question) || confidence < 0.58,
    citations: [{ id: best.document.id, title: best.document.title }],
    provider: 'faq',
  };
}

async function openAiAnswer(question: string, ranked: Array<{ document: KnowledgeDocument; score: number }>): Promise<SupportAnswer | undefined> {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  if (!apiKey || !model) return undefined;
  const selected = ranked.filter((item) => item.score > 0).slice(0, 6).map((item) => item.document);
  if (!selected.length) return undefined;
  const client = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL || undefined });
  const knowledge = selected.map((document) => `[${document.id}] ${document.title}\n${document.content}`).join('\n\n');
  const response = await client.responses.create({
    model,
    instructions: [
      '你是电商企业客服。只能依据给出的知识库回答，不得编造政策、库存、订单状态或承诺。',
      '如果知识不足、涉及退款执行、投诉、法律、人身安全或需要查询私有订单，将 handoff 设为 true。',
      '回答简洁、友好，citationIds 只能使用知识库中出现的 ID。',
      `知识库：\n${knowledge}`,
    ].join('\n'),
    input: question,
    text: {
      format: {
        type: 'json_schema',
        name: 'support_answer',
        strict: true,
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            answer: { type: 'string' },
            confidence: { type: 'number', minimum: 0, maximum: 1 },
            handoff: { type: 'boolean' },
            citationIds: { type: 'array', items: { type: 'string' }, maxItems: 6 },
          },
          required: ['answer', 'confidence', 'handoff', 'citationIds'],
        },
      },
    },
  });
  const parsed = modelAnswerSchema.parse(JSON.parse(response.output_text));
  const cited = new Set(parsed.citationIds);
  const citations = selected.filter((document) => cited.has(document.id)).map(({ id, title }) => ({ id, title }));
  return {
    text: parsed.answer,
    confidence: parsed.confidence,
    handoff: parsed.handoff || escalationPattern.test(question),
    citations,
    provider: 'openai',
  };
}

export async function answerSupport(repository: CommerceRepository, tenantId: string, question: string): Promise<SupportAnswer> {
  const ranked = rankDocuments(question, repository.listKnowledgeDocuments(tenantId));
  const fallback = faqAnswer(question, ranked);
  try {
    return await openAiAnswer(question, ranked) ?? fallback;
  } catch (error) {
    repository.audit(tenantId, 'support.provider_error', 'support_provider', null, {
      provider: 'openai',
      error: error instanceof Error ? error.message : String(error),
    });
    return fallback;
  }
}
