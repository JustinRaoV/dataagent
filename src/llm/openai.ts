import OpenAI from 'openai';
import { zodToJsonSchema } from './schema-utils.js';
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider } from './provider.js';
import type { ZodType } from 'zod';

export class OpenAIProvider implements LLMProvider {
  name = 'openai';
  private client: OpenAI;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.client = new OpenAI({ apiKey });
    this.model = model;
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: options?.temperature ?? 0.1,
      max_tokens: options?.maxTokens ?? 4096,
    });

    return {
      content: res.choices[0]?.message?.content ?? '',
      usage: {
        promptTokens: res.usage?.prompt_tokens ?? 0,
        completionTokens: res.usage?.completion_tokens ?? 0,
        cachedTokens: (res.usage as Record<string, any>)?.prompt_tokens_details?.cached_tokens ?? 0,
      },
    };
  }

  async structuredOutput<T>(
    messages: ChatMessage[],
    schema: ZodType<T>,
    schemaName: string,
    options?: ChatOptions,
  ): Promise<{ data: T; usage: { promptTokens: number; completionTokens: number } }> {
    const jsonSchema = zodToJsonSchema(schema);

    const res = await this.client.chat.completions.create({
      model: this.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: options?.temperature ?? 0.1,
      max_tokens: options?.maxTokens ?? 4096,
      tools: [
        {
          type: 'function' as const,
          function: {
            name: schemaName,
            description: `Output structured data as ${schemaName}`,
            parameters: jsonSchema,
          },
        },
      ],
      tool_choice: { type: 'function' as const, function: { name: schemaName } },
    });

    const toolCall = res.choices[0]?.message?.tool_calls?.[0];
    if (!toolCall) {
      throw new Error('No tool call returned from OpenAI structured output');
    }

    const parsed = JSON.parse(toolCall.function.arguments);
    const validated = schema.parse(parsed);

    return {
      data: validated,
      usage: {
        promptTokens: res.usage?.prompt_tokens ?? 0,
        completionTokens: res.usage?.completion_tokens ?? 0,
      },
    };
  }
}
