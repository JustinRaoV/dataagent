import { readFile } from 'fs/promises';
import { config } from '../../config.js';
import type { BusinessRule } from '../../types/kb.js';

let rules: BusinessRule[] = [];
let invertedIndex: Map<string, string> = new Map();

export async function loadBusinessRules(): Promise<void> {
  const raw = await readFile(config.paths.businessRules, 'utf-8');
  rules = JSON.parse(raw);
  buildIndex();
}

function buildIndex(): void {
  invertedIndex = new Map();
  for (const rule of rules) {
    invertedIndex.set(rule.metricName.toLowerCase(), rule.id);
    for (const alias of rule.aliases) {
      invertedIndex.set(alias.toLowerCase(), rule.id);
    }
  }
}

export function getRuleById(id: string): BusinessRule | undefined {
  return rules.find((r) => r.id === id);
}

export function getAllRules(): BusinessRule[] {
  return rules;
}

export function getIndex(): Map<string, string> {
  return invertedIndex;
}
