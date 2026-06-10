import { config } from '../config.js';
import { OpenAIProvider } from './openai.js';
import { AnthropicProvider } from './anthropic.js';
import { estimateCost } from './cost.js';
import type { LLMProvider, ChatMessage, ChatOptions, ChatResponse } from './provider.js';
import type { ZodType } from 'zod';

type Tier = 'tier1' | 'tier2' | 'tier3';

interface TierConfig {
  primary: { provider: string; model: string };
  fallback: { provider: string; model: string };
}

const providerCache = new Map<string, LLMProvider>();

function getProvider(providerName: string, model: string): LLMProvider {
  const key = `${providerName}:${model}`;
  if (providerCache.has(key)) return providerCache.get(key)!;

  let provider: LLMProvider;
  switch (providerName) {
    case 'openai':
      provider = new OpenAIProvider(config.openai.apiKey, model);
      break;
    case 'anthropic':
      provider = new AnthropicProvider(config.anthropic.apiKey, model);
      break;
    default:
      throw new Error(`Unknown provider: ${providerName}`);
  }

  providerCache.set(key, provider);
  return provider;
}

function getTierConfig(tier: Tier): TierConfig {
  return config.tiers[tier];
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return msg.includes('429') || msg.includes('500') || msg.includes('502')
      || msg.includes('503') || msg.includes('rate limit') || msg.includes('overloaded');
  }
  return false;
}

function isValidationError(err: unknown): boolean {
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return msg.includes('parse') || msg.includes('validation')
      || msg.includes('invalid') || msg.includes('expected');
  }
  return false;
}

export async function tierChat(
  tier: Tier,
  messages: ChatMessage[],
  options?: ChatOptions,
): Promise<ChatResponse & { costUsd: number }> {
  const cfg = getTierConfig(tier);
  const primary = getProvider(cfg.primary.provider, cfg.primary.model);

  try {
    const result = await primary.chat(messages, options);
    return { ...result, costUsd: estimateCost(cfg.primary.model, result.usage.promptTokens, result.usage.completionTokens, result.usage.cachedTokens ?? 0) };
  } catch (err) {
    if (isRetryableError(err)) {
      const fallback = getProvider(cfg.fallback.provider, cfg.fallback.model);
      const result = await fallback.chat(messages, options);
      return { ...result, costUsd: estimateCost(cfg.fallback.model, result.usage.promptTokens, result.usage.completionTokens, result.usage.cachedTokens ?? 0) };
    }
    throw err;
  }
}

/**
 * Structured output with retry chain:
 * 1. Function Calling with primary provider
 * 2. On validation failure: retry with temperature+0.1
 * 3. On provider failure: fallback provider
 * 4. On all failures: regex extraction from plain chat response
 */
export async function tierStructuredOutput<T>(
  tier: Tier,
  messages: ChatMessage[],
  schema: ZodType<T>,
  schemaName: string,
  options?: ChatOptions,
): Promise<{ data: T; usage: { promptTokens: number; completionTokens: number }; costUsd: number }> {
  const cfg = getTierConfig(tier);
  const primary = getProvider(cfg.primary.provider, cfg.primary.model);
  const baseTemp = options?.temperature ?? 0.1;

  function addCost(model: string, result: { data: T; usage: { promptTokens: number; completionTokens: number; cachedTokens?: number } }) {
    return { ...result, costUsd: estimateCost(model, result.usage.promptTokens, result.usage.completionTokens, result.usage.cachedTokens ?? 0) };
  }

  // Attempt 1: primary provider, base temperature
  try {
    return addCost(cfg.primary.model, await primary.structuredOutput(messages, schema, schemaName, options));
  } catch (err) {
    if (isRetryableError(err)) {
      // Attempt 2: fallback provider
      try {
        const fallback = getProvider(cfg.fallback.provider, cfg.fallback.model);
        return addCost(cfg.fallback.model, await fallback.structuredOutput(messages, schema, schemaName, options));
      } catch {
        return addCost(cfg.primary.model, await regexFallback(primary, messages, schema, options));
      }
    }

    if (isValidationError(err)) {
      // Attempt 2: retry with higher temperature
      try {
        return addCost(cfg.primary.model, await primary.structuredOutput(messages, schema, schemaName, {
          ...options,
          temperature: Math.min(baseTemp + 0.1, 1.0),
        }));
      } catch {
        // Attempt 3: fallback provider
        try {
          const fallback = getProvider(cfg.fallback.provider, cfg.fallback.model);
          return addCost(cfg.fallback.model, await fallback.structuredOutput(messages, schema, schemaName, options));
        } catch {
          // Attempt 4: regex extraction
          return addCost(cfg.primary.model, await regexFallback(primary, messages, schema, options));
        }
      }
    }

    throw err;
  }
}

async function regexFallback<T>(
  provider: LLMProvider,
  messages: ChatMessage[],
  schema: ZodType<T>,
  options?: ChatOptions,
): Promise<{ data: T; usage: { promptTokens: number; completionTokens: number } }> {
  const augmentedMessages = [
    ...messages.slice(0, -1),
    {
      role: messages[messages.length - 1].role,
      content: messages[messages.length - 1].content +
        '\n\nIMPORTANT: Respond ONLY with a valid JSON object matching the required schema. No other text.',
    },
  ] as ChatMessage[];

  const response = await provider.chat(augmentedMessages, options);

  const jsonMatch = response.content.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Regex fallback: no JSON object found in response');
  }

  const parsed = JSON.parse(jsonMatch[0]);
  const validated = schema.parse(parsed);

  return {
    data: validated,
    usage: {
      promptTokens: response.usage.promptTokens,
      completionTokens: response.usage.completionTokens,
    },
  };
}

export interface LLMHealthStatus {
  tier1: { primary: string; status: string };
  tier2: { primary: string; status: string };
  tier3: { primary: string; status: string };
}

export async function checkLLMHealth(): Promise<LLMHealthStatus> {
  const tiers: Tier[] = ['tier1', 'tier2', 'tier3'];
  const result: Record<string, { primary: string; status: string }> = {};

  for (const tier of tiers) {
    const cfg = getTierConfig(tier);
    const label = `${cfg.primary.provider}:${cfg.primary.model}`;
    try {
      const provider = getProvider(cfg.primary.provider, cfg.primary.model);
      await provider.chat(
        [{ role: 'user', content: 'ping' }],
        { maxTokens: 5, temperature: 0 },
      );
      result[tier] = { primary: label, status: 'ok' };
    } catch (err) {
      result[tier] = {
        primary: label,
        status: `error: ${err instanceof Error ? err.message.slice(0, 80) : 'unknown'}`,
      };
    }
  }

  return result as unknown as LLMHealthStatus;
}
