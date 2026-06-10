import { readFile, writeFile } from 'fs/promises';

export interface TestCase {
  id: string;
  query: string;
  domain: string;
  expectedTable: string;
  expectedSqlContains: string[];
  mode: string;
}

let testCases: TestCase[] = [];

export async function loadGoldenSet(path = 'data/golden_set/test_cases.json'): Promise<TestCase[]> {
  const raw = await readFile(path, 'utf-8');
  testCases = JSON.parse(raw);
  return testCases;
}

export function getTestCases(): TestCase[] {
  return testCases;
}

export async function addTestCase(tc: TestCase, path = 'data/golden_set/test_cases.json'): Promise<void> {
  testCases.push(tc);
  await writeFile(path, JSON.stringify(testCases, null, 2), 'utf-8');
}

export async function removeTestCase(id: string, path = 'data/golden_set/test_cases.json'): Promise<boolean> {
  const idx = testCases.findIndex((t) => t.id === id);
  if (idx < 0) return false;
  testCases.splice(idx, 1);
  await writeFile(path, JSON.stringify(testCases, null, 2), 'utf-8');
  return true;
}

export function getTestCasesByDomain(domain: string): TestCase[] {
  return testCases.filter((t) => t.domain === domain);
}

export function getTestCasesByMode(mode: string): TestCase[] {
  return testCases.filter((t) => t.mode === mode);
}
