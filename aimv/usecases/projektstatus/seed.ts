import { DatabaseSync } from 'node:sqlite';

export function seedProjekt(file: string): void {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE tickets (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, estimate REAL NOT NULL,
      milestone_id TEXT NOT NULL, assignee TEXT NOT NULL, due TEXT NOT NULL, comment TEXT,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE worklogs (
      id INTEGER PRIMARY KEY, ticket_id TEXT NOT NULL, person TEXT NOT NULL, hours REAL NOT NULL, day TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE budget (
      id TEXT PRIMARY KEY, total_eur REAL NOT NULL, rate_eur REAL NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE milestones (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, due TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE resources (
      id TEXT PRIMARY KEY, person TEXT NOT NULL, capacity_h_week REAL NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );
    CREATE TABLE risks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, probability TEXT NOT NULL, impact TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT 'projekt:alpha'
    );

    INSERT INTO milestones (id, name, due) VALUES
      ('M1', 'Konzept abgeschlossen', '2026-12-18'),
      ('M2', 'Beta', '2027-01-29'),
      ('M3', 'Go-Live', '2027-03-31');

    INSERT INTO tickets (id, title, status, estimate, milestone_id, assignee, due) VALUES
      ('T-1', 'Anforderungen erheben', 'erledigt', 3, 'M1', 'anna', '2026-12-04'),
      ('T-2', 'Architekturentwurf', 'erledigt', 5, 'M1', 'ben', '2026-12-10'),
      ('T-3', 'Datenmodell', 'in_arbeit', 3, 'M1', 'ben', '2026-12-16'),
      ('T-4', 'API-Prototyp', 'offen', 8, 'M2', 'carla', '2027-01-15'),
      ('T-5', 'UI-Prototyp', 'offen', 5, 'M2', 'anna', '2027-01-22'),
      ('T-6', 'Lasttest', 'offen', 5, 'M3', 'carla', '2027-03-10'),
      ('T-7', 'Schulung', 'offen', 2, 'M3', 'anna', '2027-03-20');

    INSERT INTO worklogs (ticket_id, person, hours, day) VALUES
      ('T-1', 'anna', 24, '2026-12-03'),
      ('T-2', 'ben', 40, '2026-12-09'),
      ('T-3', 'ben', 12, '2026-12-10');

    INSERT INTO budget (id, total_eur, rate_eur) VALUES ('B1', 60000, 100);

    INSERT INTO resources (id, person, capacity_h_week) VALUES
      ('R-anna', 'anna', 20),
      ('R-ben', 'ben', 40),
      ('R-carla', 'carla', 10);

    INSERT INTO risks (id, title, probability, impact) VALUES
      ('RI-1', 'Schlüsselperson fällt aus', 'mittel', 'hoch'),
      ('RI-2', 'Lizenzkosten steigen', 'niedrig', 'mittel');
  `);
  db.close();
}
