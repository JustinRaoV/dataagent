import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { matchRules } from '../kb/business-rule/matcher.js';
import * as store from '../kb/business-rule/store.js';
import { readFile, writeFile, mkdir } from 'fs/promises';

let originalRules: string | null = null;

const TEST_RULES = [
  {
    id: 'hard_brake_count',
    metricName: 'hard_brake_count',
    aliases: ['急刹车', '急刹', '急刹车次数', 'hard_brake'],
    formula: "COUNT(*) WHERE event_type='HARD_BRAKE'",
    unit: '次',
    note: 'test',
    relatedTables: ['drive_event_summary'],
  },
  {
    id: 'hard_brake_rate',
    metricName: 'hard_brake_rate',
    aliases: ['急刹车率', '急刹率', 'hard brake rate'],
    formula: 'hard_brake_count / total_mileage_km * 100',
    unit: '次/百公里',
    note: 'test',
    relatedTables: ['drive_event_summary', 'drive_daily_summary'],
  },
  {
    id: 'parking_success_rate',
    metricName: 'parking_success_rate',
    aliases: ['泊车成功率', '自动泊车成功率'],
    formula: 'success / total',
    unit: '%',
    note: 'test',
    relatedTables: ['parking_session_summary'],
  },
];

beforeAll(async () => {
  await mkdir('data/business_rules', { recursive: true });
  try {
    originalRules = await readFile('data/business_rules/rules.json', 'utf-8');
  } catch { originalRules = null; }
  await writeFile('data/business_rules/rules.json', JSON.stringify(TEST_RULES));
  await store.loadBusinessRules();
});

afterAll(async () => {
  if (originalRules !== null) {
    await writeFile('data/business_rules/rules.json', originalRules);
  }
});

describe('BusinessRule Matcher', () => {
  it('should match exact keyword', () => {
    const results = matchRules('上周急刹车次数');
    expect(results.length).toBe(1);
    expect(results[0].id).toBe('hard_brake_count');
  });

  it('should prefer longer match: 急刹车率 → hard_brake_rate, not hard_brake_count', () => {
    const results = matchRules('上周急刹车率是多少');
    // 急刹车率 is a longer match than 急刹车, so only hard_brake_rate should match
    const ids = results.map((r) => r.id);
    expect(ids).toContain('hard_brake_rate');
    expect(ids).not.toContain('hard_brake_count');
  });

  it('should match multiple non-overlapping rules', () => {
    const results = matchRules('对比急刹车次数和泊车成功率');
    const ids = results.map((r) => r.id);
    expect(ids).toContain('hard_brake_count');
    expect(ids).toContain('parking_success_rate');
  });

  it('should return empty for no-match query', () => {
    const results = matchRules('今天天气怎么样');
    expect(results).toHaveLength(0);
  });

  it('should match English aliases', () => {
    const results = matchRules('what is the hard brake rate');
    expect(results.length).toBeGreaterThanOrEqual(1);
    expect(results.some((r) => r.id === 'hard_brake_rate')).toBe(true);
  });
});
