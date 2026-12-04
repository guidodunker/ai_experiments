# notes-mcp

MCP-Server für Notizen, gebaut mit Spring Boot 4.2 und Spring AI 2.1 (MCP Server Starter für Spring MVC).
Transport ist Streamable HTTP unter `http://127.0.0.1:8080/mcp`. Die Notizen liegen in einer JSON-Datei.

## Tools

| Tool | Parameter | Ergebnis |
|---|---|---|
| `add_note` | `titel` (Pflicht, nicht leer), `text`, `tags[]` (optional) | angelegte Notiz |
| `list_notes` | – | alle Notizen, neueste zuerst |
| `search_notes` | `query` (nicht leer) | Notizen, deren Titel, Text oder Tags `query` enthalten (Groß-/Kleinschreibung egal) |
| `delete_note` | `id` | Bestätigung; bei unbekannter ID ein Tool-Fehler |

Eine Notiz hat die Felder `id`, `titel`, `text`, `tags` und `erstelltAm` (ISO-8601, UTC).

## Starten

Voraussetzung ist Java 21 oder neuer.

```sh
./mvnw spring-boot:run          # oder: ./mvnw package && java -jar target/notes-mcp-0.1.0-SNAPSHOT.jar
```

| Einstellung | Umgebungsvariable | Default |
|---|---|---|
| Port | `SERVER_PORT` | `8080` |
| Notizdatei (`notes.file`) | `NOTES_FILE` | `~/.notes-mcp/notes.json` |
| Erlaubte Origins (`notes.allowed-origins`) | – | `http://localhost`, `http://127.0.0.1` |

Der Server bindet nur an `127.0.0.1`.

## In Claude Code einbinden

```sh
claude mcp add --transport http notes http://127.0.0.1:8080/mcp
```

## Sicherheit

- Ein Filter prüft den `Origin`-Header. Fremde Origins bekommen `403`. Anfragen ohne `Origin` (z. B. von Claude Code)
  werden durchgelassen, Browser-Anfragen von fremden Seiten nicht. Das schützt gegen DNS-Rebinding.
- Es gibt keine Authentifizierung. Jeder Prozess auf dem lokalen Rechner kann den Server nutzen.

## Tests

```sh
./mvnw verify
```

- Unit-Tests für Repository, Service, Origin-Filter und Property-Auflösung
- Integrationstest mit echtem MCP-Client (`HttpClientStreamableHttpTransport`) gegen den laufenden Server


## auth

Abschnitt 2 von 3: Ablauf und Fehlerfälle

So läuft der erste Verbindungsaufbau aus Claude Code (claude mcp add --transport http notes http://127.0.0.1:8080/mcp, ohne Zusatzparameter):

1. Claude Code ruft POST /mcp ohne Token auf. Antwort: 401 mit WWW-Authenticate: Bearer resource_metadata="http://127.0.0.1:8080/.well-known/oauth-protected-resource".
2. Claude Code liest die Protected Resource Metadata. Sie verweist mit authorization_servers auf http://127.0.0.1:8080.
3. Claude Code liest /.well-known/oauth-authorization-server und registriert sich per POST /oauth2/register als öffentlicher Client mit Redirect-URI auf http://localhost:<port>/callback.
4. Der Browser öffnet /oauth2/authorize mit PKCE und resource=http://127.0.0.1:8080/mcp. Es folgt das Login-Formular, nach der Anmeldung die Weiterleitung mit Code zurück an Claude Code.
5. POST /oauth2/token liefert ein Access-Token (JWT, aud = MCP-URL) und ein Refresh-Token.
6. Danach laufen alle /mcp-Aufrufe mit Authorization: Bearer …. Läuft das Access-Token ab, holt Claude Code still ein neues per Refresh-Token.

Fehlerfälle:

┌──────────────────────────────────────────────────────────────────┬───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                               Fall                               │                                                           Verhalten                                                           │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ NOTES_AUTH_PASSWORD fehlt oder ist leer                          │ Der Start bricht ab, Meldung nennt die Variable.                                                                              │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Kein, abgelaufenes oder fremdes Token, falsche Audience          │ 401 mit WWW-Authenticate samt resource_metadata und error="invalid_token".                                                    │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Server-Neustart (Schlüssel und Clients sind weg)                 │ Claude Code bekommt 401 bzw. invalid_client. Man meldet sich in Claude Code über /mcp neu an. Das README dokumentiert das.    │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Falsches Passwort im Formular                                    │ Login-Seite mit Fehlermeldung. Der Server protokolliert den Fehlversuch als WARN ohne Passwort.                               │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Fremder Origin                                                   │ Wie bisher 403 durch den OriginCheckFilter, noch vor der Security-Kette.                                                      │
├──────────────────────────────────────────────────────────────────┼───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Redirect-URI bei der Registrierung nicht auf localhost/127.0.0.1 │ Die Registrierung wird abgelehnt. Das verhindert, dass ein fremd registrierter Client Codes an eine externe Adresse umleitet. │
└──────────────────────────────────────────────────────────────────┴───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

Die letzte Zeile ist eine eigene Schutzregel. Bei offener Registrierung halte ich sie für nötig. Ist der Ablauf so in Ordnung?