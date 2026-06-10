import type { ZodType } from 'zod';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
  cacheControl?: 'ephemeral';
}

export interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface ChatResponse {
  content: string;
  usage: { promptTokens: number; completionTokens: number; cachedTokens?: number };
}

export interface LLMProvider {
  name: string;
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse>;
  structuredOutput<T>(
    messages: ChatMessage[],
    schema: ZodType<T>,
    schemaName: string,
    options?: ChatOptions,
  ): Promise<{ data: T; usage: { promptTokens: number; completionTokens: number } }>;
}
