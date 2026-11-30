# Produkt

Entsteht Ticket für Ticket durch die ai_software_factory. Dieses README beschreibt Aufbau
und Regeln. Wer Aufbau oder Regeln ändert, zieht es nach.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Oberfläche mit Vite, API-Aufrufe gehen an Port 3000 |
| `npm start` | Server auf Port 3000 (`PORT`), liefert API und gebaute Oberfläche aus `dist/` |
| `npm run build` | Oberfläche nach `dist/` bauen |
| `npm run typecheck` | Typprüfung |
| `npm test` | Vitest |

## Aufbau

- `src/server/app.ts`: `buildApp` erzeugt die Fastify-Instanz mit Datenbank und Routen.
- `src/server/routes.ts`: alle Routen, JSON unter `/api/…`.
- `src/server/db.ts`: SQLite über `node:sqlite`. Schema nur über neue Einträge am Ende von `MIGRATIONS`.
- `src/server/main.ts`: Start mit `PORT` und `DB_PATH` (Default `data/app.db`).
- `src/client/`: React-Oberfläche.
- `e2e/`: End-to-End-Tests der QS (kommt später).

## Regeln

- Tests liegen neben dem Code (`*.test.ts`). API-Tests über `buildApp({ dbPath: ':memory:' })` und `app.inject`.
- SQL nur mit Parametern (`?`), nie mit zusammengesetzten Strings.
- Nur dieser Stack: TypeScript, Fastify, React mit Vite, SQLite über `node:sqlite`, Vitest. Keine externen Dienste.
