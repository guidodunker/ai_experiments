import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TestContext } from 'node:test';

export const AIMV_ROOT = resolve(import.meta.dirname, '../..');

// Unter aimv/data statt im System-Temp, damit kopierte Anwendungsfälle `zod` aus aimv/node_modules auflösen.
export function tmpDir(t: TestContext): string {
  const base = join(AIMV_ROOT, 'data', 'test-tmp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'run-'));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Unter Windows kann eine SQLite-Datei beim Aufräumen noch gesperrt sein; data/ ist ignoriert.
    }
  });
  return dir;
}
