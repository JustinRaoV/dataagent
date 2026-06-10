export interface RankedItem {
  id: string;
  score: number;
}

export function reciprocalRankFusion(
  rankings: RankedItem[][],
  k = 60,
): RankedItem[] {
  const scores = new Map<string, number>();

  for (const ranking of rankings) {
    for (let rank = 0; rank < ranking.length; rank++) {
      const item = ranking[rank];
      const prev = scores.get(item.id) ?? 0;
      scores.set(item.id, prev + 1 / (k + rank + 1));
    }
  }

  const result: RankedItem[] = [];
  for (const [id, score] of scores) {
    result.push({ id, score });
  }

  result.sort((a, b) => b.score - a.score);
  return result;
}
