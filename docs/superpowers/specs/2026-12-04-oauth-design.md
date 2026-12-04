# OAuth 2.1 für notes-mcp

Stand: 2026-12-04

## Ziel

Der MCP-Endpunkt `/mcp` nimmt nur noch Anfragen mit gültigem OAuth-2.1-Access-Token an. Claude Code holt sich das
Token selbst über den in der MCP-Spezifikation beschriebenen Ablauf. Der Befehl zum Einbinden bleibt unverändert:

```sh
claude mcp add --transport http notes http://127.0.0.1:8080/mcp
```

## Entscheidungen

| Thema | Entscheidung |
|---|---|
| Authorization Server | Eingebettet in dieselbe App (Spring Security 7, Authorization-Server-Teil). Kein weiterer Dienst. |
| Umsetzung | Spring Security direkt, keine Fremdbibliothek wie `mcp-security`. |
| Client-Registrierung | Offene Dynamic Client Registration nach RFC 7591. Nur öffentliche Clients mit PKCE (S256). |
| Benutzer | Genau einer. Name aus `NOTES_AUTH_USER`, Passwort aus `NOTES_AUTH_PASSWORD`. Notizen bleiben gemeinsam, keine Trennung pro Benutzer. |
| Persistenz | Keine. Signaturschlüssel und registrierte Clients liegen nur im Speicher. Nach einem Neustart meldet man sich in Claude Code über `/mcp` neu an. |

## Komponenten

### Abhängigkeiten

- `spring-boot-starter-security`
- `spring-boot-starter-oauth2-authorization-server`
- `spring-boot-starter-oauth2-resource-server`

Die genauen Artefaktnamen für Boot 4.2 werden beim Planen geprüft.

### Paket `notesmcp.security`

| Klasse | Aufgabe |
|---|---|
| `AuthProperties` | `notes.auth.user` (Default: Systemproperty `user.name`), `notes.auth.password` (Pflicht), `notes.auth.issuer` (Default `http://127.0.0.1:${server.port}`). Ein fehlendes oder leeres Passwort bricht den Start mit einer Meldung ab, die `NOTES_AUTH_PASSWORD` nennt. |
| `AuthorizationServerConfig` | Filterkette 1 (`@Order(1)`) für die Endpunkte des Authorization Servers: `/oauth2/authorize`, `/oauth2/token`, `/oauth2/register`, `/oauth2/jwks`, `/.well-known/oauth-authorization-server`. Offene Registrierung ohne Initial Access Token. Erlaubte Grant Types: `authorization_code` mit PKCE (S256) und `refresh_token`. In-Memory-`RegisteredClientRepository`. RSA-Schlüssel wird beim Start erzeugt und als `JWKSource` bereitgestellt. Access-Token gilt 15 Minuten, Refresh-Token 8 Stunden. |
| `ResourceServerConfig` | Filterkette 2. `/mcp/**` verlangt ein gültiges JWT: Issuer, Signatur, Ablauf und Audience werden geprüft. `/.well-known/oauth-protected-resource` (RFC 9728) und `/login` sind öffentlich. Bei `401` setzt der Server `WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource"`. CSRF ist für das Login-Formular aktiv und für `/mcp` aus. |
| `UserConfig` | `InMemoryUserDetailsManager` mit dem einen Benutzer. Das Passwort wird beim Start mit BCrypt gehasht. |
| `AudienceTokenCustomizer` | `OAuth2TokenCustomizer`. Setzt `aud` auf den Wert des `resource`-Parameters (RFC 8707), sonst auf die MCP-Ressource `<issuer>/mcp`. |
| Prüfung der Redirect-URI | Bei der Registrierung sind nur Redirect-URIs mit Host `localhost` oder `127.0.0.1`, Schema `http` und ohne Fragment erlaubt. Alle anderen Registrierungen werden abgelehnt. |

### Unverändert

`OriginCheckFilter` bleibt mit `HIGHEST_PRECEDENCE` vor der Security-Kette registriert. Notizlogik, Repository und
MCP-Tools ändern sich nicht.

## Ablauf

1. Claude Code ruft `POST /mcp` ohne Token auf. Antwort: `401` mit `WWW-Authenticate`-Header samt `resource_metadata`.
2. Claude Code liest die Protected Resource Metadata. `authorization_servers` enthält den Issuer.
3. Claude Code liest `/.well-known/oauth-authorization-server` und registriert sich per `POST /oauth2/register` als
   öffentlicher Client mit Redirect-URI auf `http://localhost:<port>/callback`.
4. Der Browser öffnet `/oauth2/authorize` mit PKCE und `resource=<issuer>/mcp`. Die Person meldet sich im
   Login-Formular an. Der Server leitet mit Authorization Code an Claude Code zurück.
5. `POST /oauth2/token` liefert ein Access-Token (JWT, `aud` = `<issuer>/mcp`) und ein Refresh-Token.
6. Alle weiteren `/mcp`-Aufrufe tragen `Authorization: Bearer …`. Nach Ablauf holt Claude Code per Refresh-Token ein
   neues Access-Token.

## Fehlerfälle

| Fall | Verhalten |
|---|---|
| `NOTES_AUTH_PASSWORD` fehlt oder ist leer | Start bricht ab. Die Meldung nennt die Variable. |
| Kein Token, abgelaufenes Token, fremde Signatur, falsche Audience | `401` mit `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="…"` (ohne `error` bei fehlendem Token). |
| Server-Neustart | Schlüssel und Clients sind weg. Claude Code erhält `401` bzw. `invalid_client`. Neuanmeldung über `/mcp` in Claude Code. |
| Falsches Passwort im Login-Formular | Login-Seite mit Fehlermeldung. Log-Eintrag auf `WARN` mit Benutzername, ohne Passwort. |
| Fremder `Origin` | `403` durch den `OriginCheckFilter`, vor der Security-Kette. |
| Redirect-URI mit anderem Host als `localhost`/`127.0.0.1`, anderem Schema oder mit Fragment | Registrierung wird mit `400` und `invalid_redirect_uri` abgelehnt. |

## Tests

### Unit-Tests

- `AuthProperties`: fehlendes oder leeres Passwort führt zu Startabbruch. Defaults für Benutzer und Issuer.
- `AudienceTokenCustomizer`: `aud` aus dem `resource`-Parameter, sonst der Default.
- Prüfung der Redirect-URI: `http://localhost:1234/callback` und `http://127.0.0.1:1234/callback` werden angenommen.
  Fremde Hosts, ein anderes Schema als `http` und URIs mit Fragment werden abgelehnt.

### Integrationstests (`@SpringBootTest`, zufälliger Port)

- `POST /mcp` ohne Token: `401` mit korrektem `WWW-Authenticate`-Header.
- `/.well-known/oauth-protected-resource` und `/.well-known/oauth-authorization-server` liefern die erwarteten Felder.
- Ganzer Flow per HTTP-Client: registrieren, Login mit CSRF-Token, `/oauth2/authorize` mit PKCE, Code aus dem
  Redirect lesen, Token holen.
- Mit diesem Token läuft der bestehende MCP-Integrationstest (`HttpClientStreamableHttpTransport`) über alle vier
  Tools. Das Token kommt per Request-Customizer in den Header.
- Token, das mit dem Server-Schlüssel signiert ist, aber eine andere Audience trägt: `401`.
- Refresh-Token liefert ein neues Access-Token.

### Manuelle Prüfung

Einmal mit Claude Code: Server einbinden, im Browser anmelden, ein Tool aufrufen. Das Ergebnis wird berichtet.

## Doku

README:

- Abschnitt „Sicherheit“ neu schreiben.
- `NOTES_AUTH_USER` und `NOTES_AUTH_PASSWORD` in die Tabelle der Einstellungen aufnehmen.
- Einrichtung in Claude Code beschreiben: unveränderter `claude mcp add`-Befehl, erster Login im Browser,
  Neuanmeldung über `/mcp` nach einem Server-Neustart.

## Nicht Teil dieser Änderung

- Persistente Schlüssel oder Clients
- Mehrere Benutzer oder Notizen pro Benutzer
- Externer Identity Provider
- Scopes zur Unterscheidung von Lese- und Schreibrechten
