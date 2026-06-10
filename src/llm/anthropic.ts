import Anthropic from '@anthropic-ai/sdk';
import { zodToJsonSchema } from './schema-utils.js';
import type { ChatMessage, ChatOptions, ChatResponse, LLMProvider } from './provider.js';
import type { ZodType } from 'zod';

export class AnthropicProvider implements LLMProvider {
  name = 'anthropic';
  private client: Anthropic;
  private model: string;

  constructor(apiKey: string, model: string) {
    this.client = new Anthropic({ apiKey });
    this.model = model;
  }

  private buildSystem(msg: ChatMessage | undefined): string | any[] {
    if (!msg) return '';
    if (!msg.cacheControl) return msg.content;
    return [{ type: 'text', text: msg.content, cache_control: { type: 'ephemeral' } }];
  }

  private buildMessages(msgs: ChatMessage[]): Anthropic.MessageParam[] {
    return msgs.map((m) => {
      if (m.cacheControl) {
        return {
          role: m.role as 'user' | 'assistant',
          content: [{ type: 'text' as const, text: m.content, cache_control: { type: 'ephemeral' } } as any],
        };
      }
      return { role: m.role as 'user' | 'assistant', content: m.content };
    });
  }

  async chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResponse> {
    const systemMsg = messages.find((m) => m.role === 'system');
    const nonSystem = messages.filter((m) => m.role !== 'system');

    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: options?.maxTokens ?? 4096,
      temperature: options?.temperature ?? 0.1,
      system: this.buildSystem(systemMsg),
      messages: this.buildMessages(nonSystem),
    });

    const textBlock = res.content.find((b) => b.type === 'text');

    return {
      content: textBlock?.text ?? '',
      usage: {
        promptTokens: res.usage.input_tokens,
        completionTokens: res.usage.output_tokens,
        cachedTokens: (res.usage as unknown as Record<string, number>).cache_read_input_tokens ?? 0,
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
    const systemMsg = messages.find((m) => m.role === 'system');
    const nonSystem = messages.filter((m) => m.role !== 'system');

    const res = await this.client.messages.create({
      model: this.model,
      max_tokens: options?.maxTokens ?? 4096,
      temperature: options?.temperature ?? 0.1,
      system: this.buildSystem(systemMsg),
      messages: this.buildMessages(nonSystem),
      tools: [
        {
          name: schemaName,
          description: `Output structured data as ${schemaName}`,
          input_schema: jsonSchema as Anthropic.Tool.InputSchema,
        },
      ],
      tool_choice: { type: 'tool' as const, name: schemaName },
    });

    const toolBlock = res.content.find((b) => b.type === 'tool_use');
    if (!toolBlock || toolBlock.type !== 'tool_use') {
      throw new Error('No tool_use block returned from Anthropic structured output');
    }

    const validated = schema.parse(toolBlock.input);

    return {
      data: validated,
      usage: {
        promptTokens: res.usage.input_tokens,
        completionTokens: res.usage.output_tokens,
      },
    };
  }
}
