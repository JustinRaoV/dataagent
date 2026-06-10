import OpenAI from 'openai';
import { config } from '../../config.js';

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!config.openai.apiKey) {
    throw new Error('Embedding unavailable: OPENAI_API_KEY not configured');
  }
  if (!client) client = new OpenAI({ apiKey: config.openai.apiKey });
  return client;
}

export async function embed(text: string): Promise<number[]> {
  try {
    const res = await getClient().embeddings.create({
      model: config.embedding.model,
      input: text,
    });
    return res.data[0].embedding;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('API key') || msg.includes('auth') || msg.includes('401')) {
      throw new Error(`Embedding API authentication failed: check OPENAI_API_KEY`);
    }
    throw new Error(`Embedding API error: ${msg}`);
  }
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  try {
    const res = await getClient().embeddings.create({
      model: config.embedding.model,
      input: texts,
    });
    return res.data.map((d) => d.embedding);
  } catch (err) {
    throw new Error(`Embedding batch API error: ${err instanceof Error ? err.message : String(err)}`);
  }
}
