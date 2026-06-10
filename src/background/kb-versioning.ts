import { readdir, cp, symlink, unlink, readlink, stat } from 'fs/promises';
import { join } from 'path';
import { invalidateKbCache } from '../kb/schema/loader.js';
import { createLogger } from '../logger.js';

const log = createLogger('kb-versioning');

const KB_BASE = 'data';
const CURRENT_LINK = join(KB_BASE, 'kb_current');

export async function getCurrentVersion(): Promise<string | null> {
  try {
    const target = await readlink(CURRENT_LINK);
    return target;
  } catch {
    return null;
  }
}

export async function createNewVersion(sourceDir: string): Promise<string> {
  const entries = await readdir(KB_BASE);
  const versions = entries
    .filter((e) => e.startsWith('kb_v'))
    .map((e) => parseInt(e.replace('kb_v', '')))
    .filter((n) => !isNaN(n));

  const nextVersion = versions.length > 0 ? Math.max(...versions) + 1 : 1;
  const newDir = join(KB_BASE, `kb_v${nextVersion}`);

  await cp(sourceDir, newDir, { recursive: true });

  return newDir;
}

export async function switchVersion(newVersionDir: string): Promise<void> {
  try {
    await unlink(CURRENT_LINK);
  } catch {
    // link doesn't exist yet
  }

  await symlink(newVersionDir, CURRENT_LINK);
  invalidateKbCache();
  log.info(` Switched to ${newVersionDir}`);
}

export async function rollbackVersion(previousVersionDir: string): Promise<void> {
  try {
    await stat(previousVersionDir);
  } catch {
    throw new Error(`Cannot rollback: ${previousVersionDir} does not exist`);
  }

  await switchVersion(previousVersionDir);
  invalidateKbCache();
  log.info(` Rolled back to ${previousVersionDir}`);
}
