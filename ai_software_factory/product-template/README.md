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
| `npx playwright test` | E2E-Tests unter `e2e/` gegen `APP_URL` (Default `http://127.0.0.1:3000`) |

## Aufbau

- `src/server/app.ts`: `buildApp` erzeugt die Fastify-Instanz mit Datenbank und Routen.
- `src/server/routes.ts`: alle Routen, JSON unter `/api/…`.
- `src/server/db.ts`: SQLite über `node:sqlite`. Schema nur über neue Einträge am Ende von `MIGRATIONS`.
- `src/server/main.ts`: Start mit `PORT` und `DB_PATH` (Default `data/app.db`). Die Fabrik startet
  diese Datei direkt mit Node; der Einstieg bleibt hier, `GET /api/health` bleibt erhalten.
- `src/client/`: React-Oberfläche.
- `e2e/`: Playwright-Tests der QS, eine Datei je Thema (`*.spec.ts`). Erste Zeile `// #<Ticket>`.
  Sie laufen gegen die deployte App mit ihren Daten aus früheren Tickets.

## Regeln

- Tests liegen neben dem Code (`*.test.ts`). API-Tests über `buildApp({ dbPath: ':memory:' })` und `app.inject`.
- SQL nur mit Parametern (`?`), nie mit zusammengesetzten Strings.
- Nur dieser Stack: TypeScript, Fastify, React mit Vite, SQLite über `node:sqlite`, Vitest. Keine externen Dienste.
- E2E-Tests schreibt nur die QS. Wer ein Verhalten absichtlich ändert, das ein E2E-Test prüft,
  passt den Test im selben Ticket an.
