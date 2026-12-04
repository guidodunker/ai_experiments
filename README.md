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
export NOTES_AUTH_PASSWORD='…'   # PowerShell: $env:NOTES_AUTH_PASSWORD = '…'
./mvnw spring-boot:run          # oder: ./mvnw package && java -jar target/notes-mcp-0.1.0-SNAPSHOT.jar
```

| Einstellung | Umgebungsvariable | Default |
|---|---|---|
| Port | `SERVER_PORT` | `8080` |
| Notizdatei (`notes.file`) | `NOTES_FILE` | `~/.notes-mcp/notes.json` |
| Erlaubte Origins (`notes.allowed-origins`) | – | `http://localhost`, `http://127.0.0.1` |
| Login-Benutzer (`notes.auth.user`) | `NOTES_AUTH_USER` | Name des Betriebssystem-Benutzers |
| Login-Passwort (`notes.auth.password`) | `NOTES_AUTH_PASSWORD` | – (Pflicht, ohne Passwort startet der Server nicht) |
| Issuer (`notes.auth.issuer`) | `NOTES_AUTH_ISSUER` | `http://127.0.0.1:<port>` |

Der Server bindet nur an `127.0.0.1`.

## In Claude Code einbinden

```sh
claude mcp add --transport http notes http://127.0.0.1:8080/mcp
```

Beim ersten Zugriff registriert sich Claude Code selbst beim Server und öffnet den Browser mit dem Login-Formular.
Dort mit `NOTES_AUTH_USER` und `NOTES_AUTH_PASSWORD` anmelden. Danach ist die Verbindung 8 Stunden gültig.

Neu anmelden (in Claude Code `/mcp`, Server `notes`, „Authenticate“) muss man:

- nach 8 Stunden, weil es keine Refresh-Tokens gibt,
- nach jedem Neustart des Servers, weil Schlüssel und registrierte Clients nur im Speicher liegen.

Den Server immer über `127.0.0.1` ansprechen, nicht über `localhost`. Der Issuer im Token hängt an der Adresse, und ein
Token mit anderem Issuer wird abgelehnt.

## Sicherheit

- `/mcp` verlangt ein OAuth-2.1-Access-Token (JWT). Ausgestellt wird es vom eingebetteten Authorization Server
  (Spring Security 7.2). Ohne gültiges Token antwortet der Server mit `401` und verweist im Header
  `WWW-Authenticate` auf `/.well-known/oauth-protected-resource`.
- Geprüft werden Signatur, Ablauf, Issuer und Audience. Die Audience muss `<issuer>/mcp` enthalten (RFC 8707).
- Clients registrieren sich dynamisch über `/oauth2/register` (RFC 7591). Die Registrierung ist offen, aber nur mit
  Redirect-URIs auf `http://localhost` oder `http://127.0.0.1`. Tokens gibt es erst nach Login des Benutzers. PKCE
  (S256) ist Pflicht.
- Es gibt genau einen Benutzer. Das Passwort wird beim Start mit BCrypt gehasht. Fehlgeschlagene Logins stehen als
  `WARN` im Log.
- Signaturschlüssel, Clients und Autorisierungen liegen nur im Speicher.
- Ein Filter prüft den `Origin`-Header. Fremde Origins bekommen `403`. Anfragen ohne `Origin` (z. B. von Claude Code)
  werden durchgelassen, Browser-Anfragen von fremden Seiten nicht. Das schützt gegen DNS-Rebinding.

| Endpunkt | Zweck |
|---|---|
| `/.well-known/oauth-protected-resource` | Protected Resource Metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server` | Authorization Server Metadata (RFC 8414) |
| `/oauth2/register` | Dynamic Client Registration |
| `/oauth2/authorize`, `/login` | Autorisierung mit Login-Formular |
| `/oauth2/token` | Token-Ausgabe |
| `/oauth2/jwks` | öffentlicher Signaturschlüssel |

## Tests

```sh
./mvnw verify
```

- Unit-Tests für Repository, Service, Origin-Filter, Property-Auflösung und die OAuth-Bausteine
  (`AuthProperties`, `ServerUrls`, Registrierungsprüfung, Audience)
- `OAuthFlowIntegrationTest` spielt den Flow von Claude Code nach: Registrierung, Login, PKCE, Token, Aufruf von `/mcp`
- Integrationstest mit echtem MCP-Client (`HttpClientStreamableHttpTransport`) und Access-Token gegen den laufenden Server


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