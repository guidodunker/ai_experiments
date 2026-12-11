import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { toJson } from '../../src/core/fingerprint.ts';
import type { Json } from '../../src/spi/types.ts';
import { fixtures } from '../../usecases/projektstatus/fake.ts';
import { budgetentwicklung } from '../../usecases/projektstatus/functions.ts';
import { seedProjekt } from '../../usecases/projektstatus/seed.ts';
import { input } from '../helpers/evaluator.ts';
import { tmpDir } from '../helpers/tmp.ts';

function query(t: Parameters<typeof tmpDir>[0], sql: string): Json[] {
  const file = join(tmpDir(t), 'projekt.db');
  seedProjekt(file);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  return toJson(db.prepare(sql).all()) as Json[];
}

test('Seed legt sieben Tickets mit Label an', (t) => {
  const rows = query(t, 'SELECT id, label FROM tickets ORDER BY id');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], { id: 'T-1', label: 'projekt:alpha' });
});

test('budgetentwicklung berechnet Verbrauch und Ampel', (t) => {
  const worklogs = query(t, 'SELECT id, ticket_id, hours FROM worklogs');
  const budget = [{ total_eur: 60000, rate_eur: 100 }];
  assert.deepEqual(budgetentwicklung(input({ worklogs, budget })), { stunden: 76, verbraucht_eur: 7600, anteil: 0.127, ampel: 'gruen' });
});

test('Fixture terminrisiko erkennt verspätete Tickets und nennt sie als refs', () => {
  const answer = fixtures.terminrisiko?.(
    input({
      milestones: [{ id: 'M1', name: 'Konzept', due: '2026-12-18' }],
      tickets: [
        { id: 'T-3', status: 'in_arbeit', due: '2026-12-20', milestone_id: 'M1' },
        { id: 'T-2', status: 'erledigt', due: '2026-12-30', milestone_id: 'M1' },
      ],
    }),
  );
  assert.deepEqual(answer?.result, { stufe: 'mittel', kritische_meilensteine: ['M1'], begruendung: 'Kritisch: M1' });
  assert.deepEqual(answer?.refs, [{ source: 'pm', table: 'tickets', id: 'T-3' }]);
});

test('Fixture ressourcen markiert Auslastung über vier Wochen', () => {
  const answer = fixtures.ressourcen?.(
    input({ prev: { rows: [{ person: 'anna', capacity_h_week: 20, offene_stunden: 56 }, { person: 'carla', capacity_h_week: 10, offene_stunden: 104 }] } }),
  );
  assert.deepEqual(answer?.result, {
    stufe: 'mittel',
    personen: ['carla'],
    auslastung: [{ person: 'anna', wochen: 2.8 }, { person: 'carla', wochen: 10.4 }],
  });
});
