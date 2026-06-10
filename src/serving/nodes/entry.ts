import { z } from 'zod';
import { tierStructuredOutput } from '../../llm/tiers.js';
import { matchRules } from '../../kb/business-rule/matcher.js';
import { getHistory } from '../../memory/session.js';
import { detectInjection, wrapUserInput } from '../../security/input-guard.js';
import { checkBudget } from '../budget-guard.js';
import { config } from '../../config.js';
import type { AgentState } from '../../types/state.js';

const EntryOutputSchema = z.object({
  pass: z.boolean(),
  rewritten_query: z.string(),
  clarification: z.string().optional(),
  features: z.object({
    needs_aggregation: z.boolean(),
    needs_comparison: z.boolean(),
    needs_attribution: z.boolean(),
    needs_multi_table: z.boolean(),
    needs_cross_domain: z.boolean(),
  }),
});

const MAX_QUERY_LENGTH = config.limits.maxQueryLength;

export async function entryNode(state: AgentState): Promise<Partial<AgentState>> {
  const { raw_query, session_id } = state;

  if (!raw_query || raw_query.trim().length === 0) {
    return {
      pass: false,
      error: 'Empty query',
      clarification: '请输入您的数据查询需求。例如：\nA. 上周各车型急刹车次数对比\nB. 本周泊车成功率\nC. 各城市车队总里程',
    };
  }

  // Handle greetings and non-query messages without LLM call
  const greetingResponse = handleGreeting(raw_query.trim());
  if (greetingResponse) {
    return {
      pass: false,
      clarification: greetingResponse,
    };
  }

  if (raw_query.length > MAX_QUERY_LENGTH) {
    return {
      pass: false,
      error: 'Query too long',
      clarification: `查询长度超过限制（${MAX_QUERY_LENGTH} 字符）。请简化您的问题，聚焦于一个具体的数据查询。`,
    };
  }

  const guard = detectInjection(raw_query);
  if (!guard.safe) {
    return {
      pass: false,
      error: guard.reason,
      clarification: '您的输入包含不安全的内容，请重新表述您的数据查询需求。',
    };
  }

  const businessRules = matchRules(raw_query);

  const history = getHistory(session_id, 3);
  const isFollowUp = detectFollowUp(raw_query, history);
  const historyContext = history.length > 0
    ? history.map((h) => {
      const parts = [`Q: ${h.query}`, `A: ${h.answer}`];
      if (h.sql) parts.push(`SQL: ${h.sql}`);
      return parts.join('\n');
    }).join('\n\n')
    : '';

  const rulesContext = businessRules.length > 0
    ? businessRules.map((r) =>
      `指标「${r.metricName}」(${r.aliases.join('/')}):\n  公式: ${r.formula}\n  单位: ${r.unit}\n  注意: ${r.note}`
    ).join('\n\n')
    : '';

  const followUpInstruction = isFollowUp
    ? `\n## 追问补全规则\n当前问题疑似追问（无主语/有指示代词/极短）。请结合上下文历史（包括 SQL 和分析结果）补全完整查询。\n\n补全策略：\n- "按X拆解/按X看" → 在前一轮查询基础上增加 GROUP BY 维度\n- "改成Y" → 替换前一轮查询中的某个条件\n- "去掉Z" → 移除前一轮查询中的某个过滤条件\n- "这个/那个" → 引用前一轮的指标或实体\n- 极短查询（≤8字且包含数据相关词） → 补全为完整查询\n\n只在追问明显依赖上下文时补全，避免把无关历史污染当前查询。`
    : '';

  const systemPrompt = `你是一个自动驾驶数仓的查询理解专家。你的任务是：
1. 判断用户问题是否是一个明确的数据查询意图（pass=true/false）
2. 将用户问题改写为标准化查询（术语标准化、消除同义问法差异）
3. 提取结构化特征位

${rulesContext ? `## 已命中的业务指标定义（改写时必须使用规范术语）\n${rulesContext}` : ''}${followUpInstruction}

## 规则
- 如果无法识别明确的数据查询意图，设 pass=false，在 clarification 中给出 2-3 个候选选项
- clarification 格式必须是结构化选项，例如：
  "您想查看的是：\nA. 广告投放收入（广告域）\nB. 财务结算收入（业财域）\n请选择 A 或 B"
- 禁止问开放问题（如"你说的急刹是什么？"），必须列出具体选项
- 改写时使用命中的指标定义中的规范术语，不要自行发明
- 改写时将相对时间引用解析为绝对日期范围（基于今天 ${new Date().toISOString().split('T')[0]}）：
  - "上周" → "CURRENT_DATE - INTERVAL '7 days' 到 CURRENT_DATE"
  - "本周" → "本周一到今天"
  - "昨天" → 具体日期
  - 保留 SQL 函数形式（CURRENT_DATE - INTERVAL '7 days'），不写死日期字面量
- features 中的布尔特征位要准确识别：
  - needs_aggregation: 需要 GROUP BY 或聚合函数
  - needs_comparison: 多维度对比（按XX对比、各XX的...）
  - needs_attribution: 归因/根因分析（为什么下降、找出异常原因）
  - needs_multi_table: 预计需要 2 张以上表
  - needs_cross_domain: 跨业务域（如同时涉及行车和泊车）`;

  const userMessage = `${historyContext ? `## 最近对话历史\n${historyContext}\n\n` : ''}## 用户当前问题\n${wrapUserInput(raw_query)}`;

  const { data, usage, costUsd } = await tierStructuredOutput(
    'tier3',
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    EntryOutputSchema,
    'entry_output',
  );

  return {
    pass: data.pass,
    rewritten_query: data.rewritten_query,
    clarification: data.clarification ?? '',
    features: data.features,
    business_rules: businessRules,
    budget_usage: {
      tokens_used: state.budget_usage.tokens_used + usage.promptTokens + usage.completionTokens,
      cost_usd: state.budget_usage.cost_usd + (costUsd ?? 0),
      llm_calls: state.budget_usage.llm_calls + 1,
    },
  };
}

const DEMONSTRATIVE_PRONOUNS = ['这个', '那个', '它的', '这些', '那些', '上面', '刚才', '前面'];

function detectFollowUp(
  query: string,
  history: { query: string; answer: string }[],
): boolean {
  if (history.length === 0) return false;

  // Very short query likely depends on context
  if (query.length <= 8) return true;

  // Contains demonstrative pronouns
  for (const pronoun of DEMONSTRATIVE_PRONOUNS) {
    if (query.includes(pronoun)) return true;
  }

  // Starts with action words without a subject (按X拆解, 改成Y, 加上Z)
  if (/^(按|改|加|换|去掉|不要|只看|再|还要)/.test(query)) return true;

  return false;
}

const GREETINGS = [
  '你好', '您好', '嗨', 'hi', 'hello', 'hey',
  '谢谢', '感谢', 'thanks', 'thank you',
  '再见', '拜拜', 'bye', 'goodbye',
  '好的', '收到', 'ok', 'okay',
];

function handleGreeting(query: string): string | null {
  const lower = query.toLowerCase().replace(/[!！。？?,.，、\s]+$/g, '');

  for (const greeting of GREETINGS) {
    if (lower === greeting || lower === greeting + '呀' || lower === greeting + '啊') {
      if (lower.startsWith('谢') || lower.startsWith('thank')) {
        return '不客气！如果还有数据查询需求，随时可以提问。';
      }
      if (lower.startsWith('再见') || lower.startsWith('拜') || lower.startsWith('bye')) {
        return '再见！';
      }
      return '你好！我是数据智能体，可以帮你查询自动驾驶数仓数据。\n请输入您的查询需求，例如：\nA. 上周各车型急刹车次数对比\nB. 本周泊车成功率\nC. 各城市车队总里程';
    }
  }

  return null;
}
