import { MemoryVectorStore } from '../vector/memory-store.js';
import { BM25 } from '../vector/bm25.js';
import { reciprocalRankFusion } from '../vector/rrf.js';
import { embed } from '../vector/embedding.js';
import { getAllEntries } from './store.js';
import { config } from '../../config.js';
import { createLogger } from '../../logger.js';
import type { ExperienceEntry, RetrievalResult } from '../../types/kb.js';

const log = createLogger('experience-retriever');

let vectorStore: MemoryVectorStore | null = null;
let bm25Index: BM25 | null = null;
let indexed = false;
let lastIndexedCount = 0;
let embeddingAvailable = true;
let embeddingBackoffUntil = 0;
const EMBEDDING_BACKOFF_MS = 5 * 60 * 1000; // 5 minutes

export async function buildExperienceIndex(): Promise<void> {
  const entries = getAllEntries();
  if (entries.length === 0) {
    indexed = true;
    lastIndexedCount = 0;
    return;
  }

  vectorStore = new MemoryVectorStore();
  bm25Index = new BM25();

  const missingEmbeddings: typeof entries = [];

  for (const entry of entries) {
    if (entry.embedding && entry.embedding.length > 0) {
      vectorStore.add(entry.id, entry.embedding, { query: entry.query });
    } else {
      missingEmbeddings.push(entry);
    }
    bm25Index.addDocument(entry.id, entry.query);
  }

  bm25Index.build();
  indexed = true;
  lastIndexedCount = entries.length;

  // Backfill missing embeddings in background
  if (missingEmbeddings.length > 0 && embeddingAvailable) {
    backfillEmbeddings(missingEmbeddings).catch(() => {});
  }
}

async function backfillEmbeddings(entries: { id: string; query: string; embedding?: number[] }[]): Promise<void> {
  log.info('Backfilling missing embeddings', { count: entries.length });
  let filled = 0;

  for (const entry of entries) {
    try {
      entry.embedding = await embed(entry.query);
      vectorStore?.add(entry.id, entry.embedding, { query: entry.query });
      filled++;
    } catch {
      embeddingAvailable = false;
      break;
    }
  }

  if (filled > 0) {
    const { saveExperience } = await import('./store.js');
    await saveExperience();
    log.info('Backfill complete', { filled, total: entries.length });
  }
}

function needsReindex(): boolean {
  return getAllEntries().length !== lastIndexedCount;
}

export async function searchExperience(
  query: string,
  topK: number = config.retrieval.experienceTopK,
): Promise<RetrievalResult[]> {
  if (!indexed || needsReindex()) await buildExperienceIndex();

  const entries = getAllEntries();
  if (entries.length === 0) return [];

  const entryMap = new Map(entries.map((e) => [e.id, e]));

  // Try vector search, fall back to BM25-only if embedding API unavailable
  let queryEmbedding: number[] | null = null;
  const shouldTryEmbedding = embeddingAvailable || Date.now() >= embeddingBackoffUntil;
  if (shouldTryEmbedding) {
    try {
      queryEmbedding = await embed(query);
      if (!embeddingAvailable) {
        embeddingAvailable = true;
        log.info('Embedding API recovered');
      }
    } catch {
      if (embeddingAvailable) {
        log.warn('Embedding API unavailable, falling back to BM25-only (will retry in 5m)');
      }
      embeddingAvailable = false;
      embeddingBackoffUntil = Date.now() + EMBEDDING_BACKOFF_MS;
    }
  }

  const vectorResults = queryEmbedding && vectorStore
    ? vectorStore.search(queryEmbedding, topK)
    : [];
  const bm25Results = bm25Index?.search(query, topK) ?? [];

  const rankings = vectorResults.length > 0
    ? [vectorResults, bm25Results]
    : [bm25Results];

  const fused = reciprocalRankFusion(rankings, config.retrieval.rrfK);

  const results: RetrievalResult[] = [];
  for (const item of fused.slice(0, topK)) {
    const entry = entryMap.get(item.id);
    if (entry) {
      results.push({ entry, score: item.score, source: vectorResults.length > 0 ? 'rrf' : 'bm25' });
    }
  }

  return results;
}

export function resetIndex(): void {
  vectorStore = null;
  bm25Index = null;
  indexed = false;
}
