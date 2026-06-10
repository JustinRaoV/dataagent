import { readFile, writeFile } from 'fs/promises';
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

export async function saveFewShot(): Promise<void> {
  await writeFile(config.paths.fewshotKb, JSON.stringify(entries, null, 2), 'utf-8');
}

export function getAllFewShot(): FewShotEntry[] {
  return entries;
}

export function getById(id: string): FewShotEntry | undefined {
  return entries.find((e) => e.id === id);
}

export function addFewShot(entry: FewShotEntry): void {
  entries.push(entry);
}

export function removeFewShot(id: string): boolean {
  const idx = entries.findIndex((e) => e.id === id);
  if (idx >= 0) { entries.splice(idx, 1); return true; }
  return false;
}
