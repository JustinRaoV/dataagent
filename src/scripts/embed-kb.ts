import { readFile, writeFile } from 'fs/promises';
import { config } from '../config.js';
import { embedBatch } from '../kb/vector/embedding.js';

async function embedKb(path: string, textField: string) {
  console.log(`[Embed] Processing ${path}...`);

  const raw = await readFile(path, 'utf-8');
  const entries = JSON.parse(raw);

  const toEmbed = entries.filter((e: any) => !e.embedding || e.embedding.length === 0);
  if (toEmbed.length === 0) {
    console.log(`[Embed] All ${entries.length} entries already have embeddings, skipping`);
    return;
  }

  console.log(`[Embed] Computing embeddings for ${toEmbed.length}/${entries.length} entries...`);

  const batchSize = 20;
  for (let i = 0; i < toEmbed.length; i += batchSize) {
    const batch = toEmbed.slice(i, i + batchSize);
    const texts = batch.map((e: any) => e[textField]);

    try {
      const embeddings = await embedBatch(texts);
      for (let j = 0; j < batch.length; j++) {
        batch[j].embedding = embeddings[j];
      }
      console.log(`[Embed] ${i + batch.length}/${toEmbed.length} done`);
    } catch (err) {
      console.error(`[Embed] Batch failed:`, err instanceof Error ? err.message : err);
      break;
    }
  }

  await writeFile(path, JSON.stringify(entries, null, 2), 'utf-8');
  console.log(`[Embed] Saved ${path}`);
}

async function main() {
  console.log('[Embed] Pre-computing embeddings for KB entries');
  console.log(`[Embed] Using model: ${config.embedding.model}\n`);

  await embedKb(config.paths.fewshotKb, 'prompt');
  await embedKb(config.paths.experienceKb, 'query');

  console.log('\n[Embed] Done!');
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
