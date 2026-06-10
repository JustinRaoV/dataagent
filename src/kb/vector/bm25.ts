interface DocTokens {
  id: string;
  tokens: string[];
  length: number;
}

const CJK_RANGE = /[一-鿿㐀-䶿豈-﫿]/;

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  // Split on whitespace first
  const parts = lower.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((t) => t.length > 0);

  for (const part of parts) {
    if (CJK_RANGE.test(part)) {
      // CJK text: emit both individual characters and bigrams for better recall
      const chars = [...part].filter((c) => /[\p{L}\p{N}]/u.test(c));
      for (const c of chars) tokens.push(c);
      for (let i = 0; i < chars.length - 1; i++) tokens.push(chars[i] + chars[i + 1]);
    } else {
      tokens.push(part);
    }
  }

  return tokens;
}

export class BM25 {
  private docs: DocTokens[] = [];
  private avgDl = 0;
  private idf: Map<string, number> = new Map();
  private k1: number;
  private b: number;

  constructor(k1 = 1.5, b = 0.75) {
    this.k1 = k1;
    this.b = b;
  }

  addDocument(id: string, text: string): void {
    const tokens = tokenize(text);
    this.docs.push({ id, tokens, length: tokens.length });
  }

  build(): void {
    const N = this.docs.length;
    if (N === 0) return;

    this.avgDl = this.docs.reduce((sum, d) => sum + d.length, 0) / N;

    const df = new Map<string, number>();
    for (const doc of this.docs) {
      const seen = new Set<string>();
      for (const token of doc.tokens) {
        if (!seen.has(token)) {
          df.set(token, (df.get(token) ?? 0) + 1);
          seen.add(token);
        }
      }
    }

    this.idf.clear();
    for (const [term, freq] of df) {
      this.idf.set(term, Math.log(1 + (N - freq + 0.5) / (freq + 0.5)));
    }
  }

  search(query: string, topK: number): { id: string; score: number }[] {
    const queryTokens = tokenize(query);
    const scores: { id: string; score: number }[] = [];

    for (const doc of this.docs) {
      let score = 0;
      const tf = new Map<string, number>();
      for (const token of doc.tokens) {
        tf.set(token, (tf.get(token) ?? 0) + 1);
      }

      for (const qt of queryTokens) {
        const idfVal = this.idf.get(qt) ?? 0;
        const termFreq = tf.get(qt) ?? 0;
        const numerator = termFreq * (this.k1 + 1);
        const denominator = termFreq + this.k1 * (1 - this.b + this.b * (doc.length / this.avgDl));
        score += idfVal * (numerator / denominator);
      }

      scores.push({ id: doc.id, score });
    }

    scores.sort((a, b) => b.score - a.score);
    return scores.slice(0, topK);
  }

  clear(): void {
    this.docs = [];
    this.avgDl = 0;
    this.idf.clear();
  }
}
