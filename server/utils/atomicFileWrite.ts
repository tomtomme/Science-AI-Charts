import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// Per-file promise queue to serialize concurrent writes to the same file path.
const writeQueues = new Map<string, Promise<void>>();

/**
 * Atomically writes UTF-8 text to `filePath` via a sibling temp file + rename,
 * serialized per path so concurrent cache writes never race or corrupt JSON.
 */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const resolved = path.resolve(filePath);
  const prev = writeQueues.get(resolved) ?? Promise.resolve();

  const next = prev
    .catch(() => {
      // Ignore prior error so subsequent writes still proceed
    })
    .then(async () => {
      const dir = path.dirname(resolved);
      const base = path.basename(resolved);
      const tmpPath = path.join(
        dir,
        `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
      );
      try {
        await fs.writeFile(tmpPath, content, 'utf-8');
        await fs.rename(tmpPath, resolved);
      } catch (err) {
        try {
          await fs.unlink(tmpPath);
        } catch {
          // Ignore cleanup errors if temp file was never created
        }
        throw err;
      }
    });

  writeQueues.set(resolved, next);
  try {
    await next;
  } finally {
    if (writeQueues.get(resolved) === next) {
      writeQueues.delete(resolved);
    }
  }
}
