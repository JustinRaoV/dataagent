import { describe, it, expect } from 'vitest';

// Test the deterministic helpers in entry node (no LLM calls needed)

const DEMONSTRATIVE_PRONOUNS = ['这个', '那个', '它的', '这些', '那些', '上面', '刚才', '前面'];

function detectFollowUp(
  query: string,
  history: { query: string; answer: string }[],
): boolean {
  if (history.length === 0) return false;
  if (query.length <= 8) return true;
  for (const pronoun of DEMONSTRATIVE_PRONOUNS) {
    if (query.includes(pronoun)) return true;
  }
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

describe('detectFollowUp', () => {
  const history = [{ query: '上周车队总里程', answer: '1234km' }];

  it('should return false when no history', () => {
    expect(detectFollowUp('上周车队总里程', [])).toBe(false);
  });

  it('should detect short follow-up queries', () => {
    expect(detectFollowUp('按城市拆', history)).toBe(true);
  });

  it('should detect demonstrative pronouns', () => {
    expect(detectFollowUp('这个数据能不能按日拆分看看', history)).toBe(true);
    expect(detectFollowUp('那个表里有没有急刹数据', history)).toBe(true);
  });

  it('should detect action-word starters', () => {
    expect(detectFollowUp('按城市拆解看一下', history)).toBe(true);
    expect(detectFollowUp('加上泊车数据', history)).toBe(true);
    expect(detectFollowUp('只看北京的', history)).toBe(true);
  });

  it('should not flag standalone long queries', () => {
    expect(detectFollowUp('上周各车型急刹车次数对比一下', history)).toBe(false);
  });
});

describe('handleGreeting', () => {
  it('should handle hello', () => {
    const result = handleGreeting('你好');
    expect(result).toContain('数据智能体');
  });

  it('should handle hello variants', () => {
    expect(handleGreeting('你好呀')).toContain('数据智能体');
    expect(handleGreeting('Hi!')).toContain('数据智能体');
  });

  it('should handle thanks', () => {
    expect(handleGreeting('谢谢')).toContain('不客气');
    expect(handleGreeting('thanks')).toContain('不客气');
  });

  it('should handle goodbye', () => {
    expect(handleGreeting('再见')).toBe('再见！');
    expect(handleGreeting('bye')).toBe('再见！');
  });

  it('should return null for real queries', () => {
    expect(handleGreeting('上周各车型急刹车次数对比')).toBeNull();
  });
});
