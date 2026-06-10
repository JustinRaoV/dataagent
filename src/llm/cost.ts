// Approximate pricing per 1M tokens (input/output) as of 2025
const MODEL_PRICING: Record<string, { inputPer1M: number; outputPer1M: number; cachedInputPer1M: number }> = {
  'claude-sonnet-4-20250514': { inputPer1M: 3, outputPer1M: 15, cachedInputPer1M: 0.3 },
  'claude-haiku-4-20250414': { inputPer1M: 0.8, outputPer1M: 4, cachedInputPer1M: 0.08 },
  'gpt-4o': { inputPer1M: 2.5, outputPer1M: 10, cachedInputPer1M: 1.25 },
  'gpt-4o-mini': { inputPer1M: 0.15, outputPer1M: 0.6, cachedInputPer1M: 0.075 },
};

const DEFAULT_PRICING = { inputPer1M: 1, outputPer1M: 5, cachedInputPer1M: 0.1 };

export function estimateCost(
  model: string,
  promptTokens: number,
  completionTokens: number,
  cachedTokens = 0,
): number {
  const pricing = MODEL_PRICING[model] ?? DEFAULT_PRICING;
  const uncachedInput = promptTokens - cachedTokens;
  const inputCost = (uncachedInput / 1_000_000) * pricing.inputPer1M;
  const cachedCost = (cachedTokens / 1_000_000) * pricing.cachedInputPer1M;
  const outputCost = (completionTokens / 1_000_000) * pricing.outputPer1M;
  return inputCost + cachedCost + outputCost;
}
