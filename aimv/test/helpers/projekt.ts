import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { Engine } from '../../src/core/engine.ts';
import { FakeLlm } from '../../src/llm/fake.ts';
import { fixtures } from '../../usecases/projektstatus/fake.ts';
import { seedProjekt } from '../../usecases/projektstatus/seed.ts';
import { AIMV_ROOT, tmpDir } from './tmp.ts';

export const PROJEKT_VIEW = join(AIMV_ROOT, 'usecases', 'projektstatus', 'view.yaml');
export const STICHTAG = new Date('2026-12-11T09:00:00Z');
export const PM = 'projektstatus.pm';

export interface Projekt {
  engine: Engine;
  fake: FakeLlm;
  dir: string;
  exec(sql: string, ...params: (string | number | null)[]): void;
  reopen(): Promise<Engine>;
  setNow(now: Date): void;
}

export async function openProjekt(t: TestContext, options: { dir?: string; view?: string } = {}): Promise<Projekt> {
  const dir = options.dir ?? tmpDir(t);
  const dataFile = join(dir, 'projekt.db');
  if (!existsSync(dataFile)) seedProjekt(dataFile);
  let now = STICHTAG;
  const fake = new FakeLlm();
  fake.register(fixtures);
  const open = () =>
    Engine.open({
      views: [options.view ?? PROJEKT_VIEW],
      storePath: join(dir, 'store.db'),
      dataDir: dir,
      llm: { fake },
      defaultLlm: 'fake',
      clock: () => now,
    });
  const db = new DatabaseSync(dataFile);
  const projekt: Projekt = {
    engine: await open(),
    fake,
    dir,
    exec(sql, ...params) {
      db.prepare(sql).run(...params);
    },
    async reopen() {
      projekt.engine.close();
      projekt.engine = await open();
      return projekt.engine;
    },
    setNow(value) {
      now = value;
    },
  };
  t.after(() => {
    projekt.engine.close();
    db.close();
  });
  return projekt;
}

/** Kopiert einen Anwendungsfall, damit ein Test seine Definition ändern kann. */
export function copyUsecase(t: TestContext, name: string): { dir: string; view: string } {
  const dir = tmpDir(t);
  cpSync(join(AIMV_ROOT, 'usecases', name), join(dir, name), { recursive: true });
  return { dir, view: join(dir, name, 'view.yaml') };
}
