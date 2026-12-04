---
name: notizen
description: Notizen über den MCP-Server `notes` anlegen, auflisten, durchsuchen und löschen (Tools mcp__notes__add_note, list_notes, search_notes, delete_note). Verwenden, sobald die Person eine Notiz erwähnt oder etwas festhalten, wiederfinden oder entfernen will, etwa „neue Notiz …“, „merk dir …“, „zeig alle Notizen“, „suche notiz: …“, „was hab ich zu X notiert?“, „lösch die ältere Notiz“, auch in Kurzform wie „Titel: … · Text: … · Tags: …“. Nicht für Dateien im Repo, Claude-Memory, Confluence oder Claude Docs.
---

# Notizen

Der MCP-Server `notes` speichert Notizen mit `id`, `titel`, `text`, `tags` und `erstelltAm` (UTC). Dieser Skill legt fest, wie Anfragen auf die vier Tools abgebildet und die Ergebnisse gezeigt werden.

## Tools laden

Die Tools sind zurückgestellt. Vor dem ersten Aufruf in einer Sitzung mit `ToolSearch` laden, am besten alle auf einmal:

```
select:mcp__notes__add_note,mcp__notes__list_notes,mcp__notes__search_notes,mcp__notes__delete_note
```

Schlägt die Verbindung fehl, der Person sagen, dass der Server `notes` nicht erreichbar ist. Notizen nicht ersatzweise in Dateien oder im Memory ablegen, denn dort findet der Server sie später nicht.

## Anlegen (`add_note`)

- Kurzform zerlegen: `Titel: Dojo-Ideen · Text: mcp sind toll · Tags: dojo, mcp` ergibt `titel="Dojo-Ideen"`, `text="mcp sind toll"`, `tags=["dojo","mcp"]`. Trenner können `·`, `|`, `;` oder Zeilenumbrüche sein. Tags an Kommas trennen und Leerraum entfernen.
- Ohne Kurzform den Titel aus der Anfrage ableiten, z. B. „merk dir: Pizza für Freitag bestellen“ ergibt Titel „Pizza bestellen“ und den ganzen Satz als Text.
- Der Titel darf nicht leer sein. Fehlt er und lässt er sich nicht sinnvoll ableiten, nachfragen.
- `text` ist Pflicht, darf aber leer sein. Tags weglassen, wenn keine genannt sind. Keine Tags erfinden.
- Rückmeldung in einem Satz: Titel, Text, Tags und die ID.

## Auflisten (`list_notes`) und Suchen (`search_notes`)

- „Zeig alle Notizen“ → `list_notes`. „Suche notiz: X“ oder „was hab ich zu X?“ → `search_notes` mit `query="X"`.
- Die Suche prüft Titel, Text und Tags als Teilstring ohne Rücksicht auf Groß- und Kleinschreibung. Sagen, wo der Begriff gefunden wurde, wenn das nicht offensichtlich ist (z. B. „nur in den Tags“).
- Ergebnisse als Tabelle, neueste zuerst, wie vom Server geliefert:

```
| # | Titel | Text | Tags | Erstellt (UTC) |
|---|-------|------|------|----------------|
| 1 | Dojo-Ideen | mcp sind toll | dojo, mcp | 04.12.2026, 09:33 |
| 2 | dojo-feedback | *(leer)* | mcp | 02.12.2026, 12:34 |
```

- Datum als `TT.MM.JJJJ, HH:MM` in UTC, denn der Server liefert UTC und eine Umrechnung wäre geraten. Leeren Text als `*(leer)*` zeigen. IDs nur zeigen, wenn die Person danach fragt.
- Darüber einen Satz mit der Anzahl. Keine Treffer: das sagen und gegebenenfalls einen kürzeren Suchbegriff vorschlagen.
- Fallen Dubletten auf (gleicher Titel und Text), darauf hinweisen und anbieten, eine davon zu löschen. Nicht ungefragt löschen.

## Löschen (`delete_note`)

`delete_note` braucht die ID und löscht endgültig. Die ID nie raten oder aus dem Gedächtnis rekonstruieren:

1. Die gemeinte Notiz über `list_notes` oder `search_notes` ermitteln, auch wenn eine frühere Liste im Gespräch steht, denn der Bestand kann sich geändert haben.
2. Ist genau eine Notiz gemeint, direkt löschen. „Die ältere“ oder „die neuere“ über `erstelltAm` auflösen, „die zweite“ über die Reihenfolge der zuletzt gezeigten Tabelle.
3. Passen mehrere Notizen und die Anfrage entscheidet nicht zwischen ihnen, die Kandidaten als Tabelle zeigen und nachfragen.
4. Rückmeldung: welche Notiz gelöscht wurde (Titel und Datum) und was noch übrig ist.

## Fehler

Der Server meldet Fehler (leerer Titel, leerer Suchbegriff, unbekannte ID) als Tool-Fehler. Die Meldung sinngemäß auf Deutsch weitergeben und den nächsten Schritt nennen, z. B. bei unbekannter ID neu auflisten.
