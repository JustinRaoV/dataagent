import { readFile, writeFile } from 'fs/promises';

export interface VectorEntry {
  id: string;
  vector: number[];
  metadata: Record<string, unknown>;
}

export interface SearchResult {
  id: string;
  score: number;
  metadata: Record<string, unknown>;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export class MemoryVectorStore {
  private entries: VectorEntry[] = [];
  private persistPath: string | null;

  constructor(persistPath?: string) {
    this.persistPath = persistPath ?? null;
  }

  async load(): Promise<void> {
    if (!this.persistPath) return;
    try {
      const raw = await readFile(this.persistPath, 'utf-8');
      this.entries = JSON.parse(raw);
    } catch {
      this.entries = [];
    }
  }

  async save(): Promise<void> {
    if (!this.persistPath) return;
    await writeFile(this.persistPath, JSON.stringify(this.entries), 'utf-8');
  }

  add(id: string, vector: number[], metadata: Record<string, unknown> = {}): void {
    const existing = this.entries.findIndex((e) => e.id === id);
    if (existing >= 0) {
      this.entries[existing] = { id, vector, metadata };
    } else {
      this.entries.push({ id, vector, metadata });
    }
  }

  remove(id: string): boolean {
    const idx = this.entries.findIndex((e) => e.id === id);
    if (idx >= 0) {
      this.entries.splice(idx, 1);
      return true;
    }
    return false;
  }

  search(queryVector: number[], topK: number): SearchResult[] {
    const scored = this.entries.map((entry) => ({
      id: entry.id,
      score: cosineSimilarity(queryVector, entry.vector),
      metadata: entry.metadata,
    }));

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  size(): number {
    return this.entries.length;
  }

  getAll(): VectorEntry[] {
    return this.entries;
  }
}
