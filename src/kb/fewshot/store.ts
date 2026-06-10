import { readFile } from 'fs/promises';
import { config } from '../../config.js';
import type { FewShotEntry } from '../../types/kb.js';

let entries: FewShotEntry[] = [];

export async function loadFewShot(): Promise<void> {
  try {
    const raw = await readFile(config.paths.fewshotKb, 'utf-8');
    entries = JSON.parse(raw);
  } catch {
    entries = [];
  }
}

export function getAllFewShot(): FewShotEntry[] {
  return entries;
}

export function getById(id: string): FewShotEntry | undefined {
  return entries.find((e) => e.id === id);
}
