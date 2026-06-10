import { MemoryVectorStore } from '../vector/memory-store.js';
import { BM25 } from '../vector/bm25.js';
import { embed } from '../vector/embedding.js';
import { getAllFewShot } from './store.js';
import { config } from '../../config.js';
import type { FewShotEntry } from '../../types/kb.js';

let vectorStore: MemoryVectorStore | null = null;
let bm25Index: BM25 | null = null;
let indexed = false;
let embeddingAvailable = true;

export async function buildFewShotIndex(): Promise<void> {
  const entries = getAllFewShot();
  if (entries.length === 0) {
    indexed = true;
    return;
  }

  vectorStore = new MemoryVectorStore();
  bm25Index = new BM25();

  for (const entry of entries) {
    if (entry.embedding && entry.embedding.length > 0) {
      vectorStore.add(entry.id, entry.embedding, { prompt: entry.prompt });
    }
    bm25Index.addDocument(entry.id, entry.prompt + ' ' + entry.note);
  }

  bm25Index.build();
  indexed = true;
}

export async function searchFewShot(
  query: string,
  slots: number = config.retrieval.fewshotSlots,
): Promise<FewShotEntry[]> {
  if (!indexed) await buildFewShotIndex();

  const entries = getAllFewShot();
  if (entries.length === 0) return [];

  const entryMap = new Map(entries.map((e) => [e.id, e]));

  // Try vector search with BM25 fallback
  if (embeddingAvailable && vectorStore && vectorStore.size() > 0) {
    try {
      const queryEmbedding = await embed(query);
      const results = vectorStore.search(queryEmbedding, slots);
      const matched = results.map((r) => entryMap.get(r.id)).filter((e): e is FewShotEntry => !!e);
      if (matched.length > 0) return matched;
    } catch {
      embeddingAvailable = false;
    }
  }

  // BM25 fallback
  if (bm25Index) {
    const results = bm25Index.search(query, slots);
    const matched = results.map((r) => entryMap.get(r.id)).filter((e): e is FewShotEntry => !!e);
    if (matched.length > 0) return matched;
  }

  // Last resort: return first N entries
  return entries.slice(0, slots);
}

export function resetIndex(): void {
  vectorStore = null;
  indexed = false;
}
