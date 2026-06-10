import type { QueryFeatures } from '../../types/state.js';

interface DomainRoutingRule {
  domain: string;
  keywords: string[];
  featureHints: Partial<QueryFeatures>;
  description: string;
}

const DOMAIN_ROUTING_TABLE: DomainRoutingRule[] = [
  {
    domain: 'driving',
    keywords: [
      '行车', '车速', '加速度', '急刹', '急刹车', '急加速', '急转向',
      '油门', '刹车', '档位', '行驶', '里程', '驾驶', '遥测',
      '接管', '接管率', '人工接管', '自动驾驶',
      '平均车速', '总里程', '行驶时长',
      'drive', 'driving', 'brake', 'acceleration', 'speed', 'mileage',
      'hard brake', 'hard braking', 'hard acceleration', 'sharp turn', 'steering',
      'takeover', 'takeover rate', 'human takeover',
      'average speed', 'total mileage', 'driving duration',
      'hard_brake', 'hard_acceleration', 'takeover_rate',
    ],
    featureHints: {},
    description: '行车场景：秒级遥测 + 行车特征/事件汇总 + 日报统计',
  },
  {
    domain: 'parking',
    keywords: [
      '泊车', '泊入', '泊出', '停车', '车位', '泊车成功', '泊车耗时',
      '泊车成功率', '泊车次数', '自动泊车',
      'parking', 'park', 'slot', 'parking success', 'parking duration',
      'auto parking', 'parking_success',
    ],
    featureHints: {},
    description: '泊车场景：秒级遥测 + 单次 session 汇总',
  },
  {
    domain: 'obstacle',
    keywords: [
      '障碍物', '感知', '漏报', '误报', '检测', '置信度',
      '漏报率', '误报率', '检测率', '行人', '骑行者',
      'obstacle', 'detection', 'perception', 'pedestrian', 'cyclist',
      'false positive', 'false negative', 'miss rate', 'detection rate',
      'false_positive', 'false_negative',
    ],
    featureHints: {},
    description: '障碍物感知：帧级检测 + 事件汇总',
  },
  {
    domain: 'derived',
    keywords: [
      '日报', '周报', '月报', '版本对比', '车队', '宽表', '特征表',
      '车队表现', '综合指标', '车队级', '综合日报', '总体表现',
      '各车队', '车队对比', '综合绩效', '整体概览',
      'daily', 'weekly', 'monthly', 'fleet', 'fleet report', 'fleet performance',
      'overall performance', 'comprehensive', 'summary report',
      'version_comparison', 'derived', 'fleet_daily_report',
    ],
    featureHints: {},
    description: '基于秒级加工的派生宽表与特征表（车队级综合日报）',
  },
];

export interface DomainMatch {
  domain: string;
  score: number;
  matchedKeywords: string[];
}

export function routeToDomains(
  query: string,
  features: QueryFeatures,
): DomainMatch[] {
  const queryLower = query.toLowerCase();
  const matches: DomainMatch[] = [];

  for (const rule of DOMAIN_ROUTING_TABLE) {
    const matchedKeywords: string[] = [];
    for (const kw of rule.keywords) {
      if (queryLower.includes(kw.toLowerCase())) {
        matchedKeywords.push(kw);
      }
    }

    if (matchedKeywords.length > 0) {
      // Score: keyword count as primary, total matched character length as tiebreaker
      const charScore = matchedKeywords.reduce((sum, kw) => sum + kw.length, 0);
      matches.push({
        domain: rule.domain,
        score: matchedKeywords.length * 1000 + charScore,
        matchedKeywords,
      });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, 3);
}

export function getDomainDescription(domain: string): string {
  const rule = DOMAIN_ROUTING_TABLE.find((r) => r.domain === domain);
  return rule?.description ?? '';
}

export function getAllDomains(): string[] {
  return DOMAIN_ROUTING_TABLE.map((r) => r.domain);
}

export const DOMAIN_KEYWORDS = new Set(
  DOMAIN_ROUTING_TABLE.flatMap((r) => r.keywords.map((k) => k.toLowerCase())),
);
