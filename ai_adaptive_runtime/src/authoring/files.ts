import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parse } from 'yaml';
import { isRecord } from '../json.ts';
import { ConflictError, InvalidRequestError, NotFoundError } from './errors.ts';

export interface SpecFileInfo {
  path: string;
  application: string;
  version: string;
}

export interface SpecFile {
  path: string;
  source: string;
  hash: string;
}

export function contentHash(source: string): string {
  return createHash('sha256').update(source).digest('hex');
}

/** Spezifikationen als YAML-Dateien unterhalb eines Wurzelordners; Pfade sind relativ mit `/`. */
export class SpecFiles {
  readonly #root: string;

  constructor(root: string) {
    this.#root = resolve(root);
  }

  list(): SpecFileInfo[] {
    if (!existsSync(this.#root)) return [];
    const result: SpecFileInfo[] = [];
    for (const entry of readdirSync(this.#root, { recursive: true }).map(String)) {
      const full = join(this.#root, entry);
      if (!entry.endsWith('.yaml') || !statSync(full).isFile()) continue;
      let data: unknown;
      try {
        data = parse(readFileSync(full, 'utf8'));
      } catch {
        continue;
      }
      if (!isRecord(data) || typeof data.application !== 'string') continue;
      result.push({ path: entry.split(sep).join('/'), application: data.application, version: data.version === undefined ? '' : String(data.version) });
    }
    return result.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  read(path: string): SpecFile {
    const full = this.#resolve(path);
    if (!existsSync(full)) throw new NotFoundError(`Datei ${path} nicht gefunden`);
    const source = readFileSync(full, 'utf8');
    return { path, source, hash: contentHash(source) };
  }

  /** `baseHash` ist der Hash des zuletzt gelesenen Inhalts; `null` heißt, die Datei darf noch nicht existieren. */
  write(path: string, source: string, baseHash: string | null): SpecFile {
    const full = this.#resolve(path);
    const currentHash = existsSync(full) ? contentHash(readFileSync(full, 'utf8')) : null;
    if (currentHash !== baseHash) {
      const message =
        currentHash === null ? `Datei ${path} existiert nicht mehr` : baseHash === null ? `Datei ${path} existiert bereits` : `Datei ${path} wurde inzwischen geändert`;
      throw new ConflictError(message, currentHash);
    }
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, source);
    return { path, source, hash: contentHash(source) };
  }

  #resolve(path: string): string {
    const invalid = new InvalidRequestError(`Ungültiger Pfad ${path || '(leer)'}: erlaubt sind relative Pfade auf .yaml unterhalb des Spec-Ordners`);
    if (!path.endsWith('.yaml') || isAbsolute(path) || /[:\\]/.test(path)) throw invalid;
    const full = resolve(this.#root, path);
    const rel = relative(this.#root, full);
    if (rel.startsWith('..') || isAbsolute(rel)) throw invalid;
    return full;
  }
}
