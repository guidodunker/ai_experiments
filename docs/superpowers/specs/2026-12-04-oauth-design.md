# OAuth 2.1 für notes-mcp

Stand: 2026-12-04 (überarbeitet nach Prototyp gegen Spring Security 7.2)

## Ziel

Der MCP-Endpunkt `/mcp` nimmt nur noch Anfragen mit gültigem OAuth-2.1-Access-Token an. Claude Code holt sich das
Token selbst über den in der MCP-Spezifikation beschriebenen Ablauf. Der Befehl zum Einbinden bleibt unverändert:

```sh
claude mcp add --transport http notes http://127.0.0.1:8080/mcp
```

## Entscheidungen

| Thema | Entscheidung |
|---|---|
| Authorization Server | Eingebettet in dieselbe App (Spring Security 7.2, Authorization-Server-Teil). Kein weiterer Dienst. |
| Umsetzung | Spring Security direkt, keine Fremdbibliothek wie `mcp-security`. |
| Client-Registrierung | Offene Dynamic Client Registration nach RFC 7591. Nur öffentliche Clients mit PKCE (S256). |
| Benutzer | Genau einer. Name aus `NOTES_AUTH_USER`, Passwort aus `NOTES_AUTH_PASSWORD`. Notizen bleiben gemeinsam, keine Trennung pro Benutzer. |
| Persistenz | Keine. Signaturschlüssel und registrierte Clients liegen nur im Speicher. Nach einem Neustart meldet man sich in Claude Code über `/mcp` neu an. |
| Token-Laufzeit | Access-Token 8 Stunden, kein Refresh-Token. Spring Security gibt öffentlichen Clients grundsätzlich kein Refresh-Token aus (im Prototyp belegt). Ein Nachbau wurde verworfen, weil er tief in sicherheitsrelevantes Verhalten eingreift. |

## Komponenten

### Abhängigkeiten

- `spring-boot-starter-security-oauth2-authorization-server`
- `spring-boot-starter-security-oauth2-resource-server`
- `spring-boot-starter-security-test` (Scope `test`)

### Paket `notesmcp.security`

| Klasse | Aufgabe |
|---|---|
| `AuthProperties` | `notes.auth.user` (Default: Systemproperty `user.name`), `notes.auth.password` (Pflicht), `notes.auth.issuer` (optional). Ein fehlendes oder leeres Passwort bricht den Start mit einer Meldung ab, die `NOTES_AUTH_PASSWORD` nennt. |
| `ServerUrls` | Liefert Issuer und MCP-Ressource (`<issuer>/mcp`). Ohne konfigurierten Issuer gilt `http://127.0.0.1:<port>`; den Port liest die Klasse beim Start des Webservers. |
| `AuthorizationServerConfig` | Filterkette 1 (`@Order(1)`) für die Endpunkte des Authorization Servers: `/oauth2/authorize`, `/oauth2/token`, `/oauth2/register`, `/oauth2/jwks`, `/.well-known/oauth-authorization-server`. `/oauth2/register` ist ohne Anmeldung erreichbar (offene Registrierung). Metadaten nennen als Auth-Methode nur `none` und als Grant Type nur `authorization_code`. Revocation, Introspection und DPoP stehen nicht in den Metadaten, weil öffentliche Clients sie hier nicht nutzen können. Registrierte Clients bekommen PKCE-Pflicht, keine Consent-Seite und ein Access-Token von 8 Stunden. Der RSA-Schlüssel wird beim Start erzeugt. Der Issuer im Token kommt aus der Anfrage-URL. |
| `InMemoryClientRepository` | `RegisteredClientRepository` auf Basis zweier Maps. Darf beim Start leer sein, anders als `InMemoryRegisteredClientRepository`. |
| `LoopbackClientRegistrationValidator` | Prüft jede Registrierung: Redirect-URIs nur `http://localhost` oder `http://127.0.0.1` ohne Fragment, sonst `invalid_redirect_uri`. Grant Types nur `authorization_code` und `refresh_token`, sonst `invalid_client_metadata`. `refresh_token` bleibt erlaubt, damit Registrierungen von Clients, die ihn anfragen, nicht scheitern. Ausgestellt wird er trotzdem nicht. `token_endpoint_auth_method` muss `none` sein, sonst `invalid_client_metadata`. Fehlt die Angabe, gilt nach RFC 7591 `client_secret_basic`, also wird auch eine Registrierung ohne Auth-Methode abgelehnt. |
| `AudienceTokenCustomizer` | Setzt `aud` im Access-Token auf den `resource`-Parameter der Autorisierungsanfrage (RFC 8707), ohne Parameter auf `<issuer>/mcp`. |
| `ResourceServerConfig` | Filterkette 2 für `/mcp`, `/mcp/**` und `/.well-known/oauth-protected-resource/**`. Verlangt ein gültiges JWT. Geprüft werden Signatur, Ablauf, `iss` = Issuer und `aud` enthält `<issuer>/mcp`. Protected Resource Metadata (RFC 9728) mit `resource` = `<issuer>/mcp` und `authorization_servers` = `[<issuer>]`, `tls_client_certificate_bound_access_tokens` = `false`. Zustandslos, CSRF aus. |
| `UserConfig` | Filterkette 3 für alles Übrige mit Login-Formular. `InMemoryUserDetailsManager` mit dem einen Benutzer, Passwort beim Start mit BCrypt gehasht. Fehlgeschlagene Logins werden auf `WARN` mit Benutzername protokolliert. |

### Unverändert

`OriginCheckFilter` bleibt mit `HIGHEST_PRECEDENCE` vor der Security-Kette registriert. Notizlogik, Repository und
MCP-Tools ändern sich nicht.

## Ablauf

1. Claude Code ruft `POST /mcp` ohne Token auf. Antwort: `401` mit
   `WWW-Authenticate: Bearer resource_metadata="<issuer>/.well-known/oauth-protected-resource"`.
2. Claude Code liest die Protected Resource Metadata. `authorization_servers` enthält den Issuer.
3. Claude Code liest `/.well-known/oauth-authorization-server` und registriert sich per `POST /oauth2/register` als
   öffentlicher Client mit Redirect-URI auf `http://localhost:<port>/callback`.
4. Der Browser öffnet `/oauth2/authorize` mit PKCE und `resource=<issuer>/mcp`. Die Person meldet sich im
   Login-Formular an. Der Server leitet mit Authorization Code an Claude Code zurück.
5. `POST /oauth2/token` liefert ein Access-Token (JWT, `aud` = `<issuer>/mcp`, 8 Stunden gültig).
6. Alle weiteren `/mcp`-Aufrufe tragen `Authorization: Bearer …`. Nach Ablauf meldet man sich in Claude Code über
   `/mcp` neu an.

Den Server immer über `127.0.0.1` ansprechen. Ein Token, das über `localhost` geholt wurde, trägt einen anderen Issuer
und wird abgelehnt.

## Fehlerfälle

| Fall | Verhalten |
|---|---|
| `NOTES_AUTH_PASSWORD` fehlt oder ist leer | Start bricht ab. Die Meldung nennt die Variable. |
| Kein Token | `401` mit `WWW-Authenticate: Bearer resource_metadata="…"`. |
| Ungültiges oder abgelaufenes Token, fremde Signatur, falscher Issuer, falsche Audience | `401` mit `WWW-Authenticate: Bearer error="invalid_token", …, resource_metadata="…"`. |
| Server-Neustart | Schlüssel und Clients sind weg. Claude Code erhält `401` bzw. `invalid_client`. Neuanmeldung über `/mcp` in Claude Code. |
| Falsches Passwort im Login-Formular | Redirect auf `/login?error`. Log-Eintrag auf `WARN` mit Benutzername, ohne Passwort. |
| Fremder `Origin` | `403` durch den `OriginCheckFilter`, vor der Security-Kette. |
| Redirect-URI mit anderem Host als `localhost`/`127.0.0.1`, anderem Schema oder mit Fragment | Registrierung wird mit `400` und `invalid_redirect_uri` abgelehnt. |
| Registrierung mit anderem Grant Type als `authorization_code`/`refresh_token` | `400` mit `invalid_client_metadata`. |
| Registrierung ohne `token_endpoint_auth_method` oder mit einem anderen Wert als `none` | `400` mit `invalid_client_metadata`. |

## Tests

### Unit-Tests

- `AuthProperties`: fehlendes oder leeres Passwort bricht ab. Defaults für Benutzer und Issuer.
- `ServerUrls`: konfigurierter Issuer gilt sofort. Ohne Issuer vor dem Start eine Ausnahme, danach `127.0.0.1:<port>`.
- `LoopbackClientRegistrationValidator`: Loopback-URIs werden angenommen. Fremde Hosts, ein anderes Schema als `http`,
  URIs mit Fragment, unzulässige Grant Types und Auth-Methoden außer `none` (auch eine fehlende) werden abgelehnt.
- `AudienceTokenCustomizer`: `aud` aus dem `resource`-Parameter, sonst der Default. Andere Token-Typen bleiben
  unverändert.

### Integrationstests (`@SpringBootTest`, zufälliger Port)

- `POST /mcp` ohne Token: `401` mit korrektem `WWW-Authenticate`-Header.
- `/.well-known/oauth-protected-resource` und `/.well-known/oauth-authorization-server` liefern die erwarteten Felder.
- Registrierung mit fremder Redirect-URI: `400`, `invalid_redirect_uri`.
- Registrierung ohne `token_endpoint_auth_method`: `400`, `invalid_client_metadata`.
- Ganzer Flow per HTTP-Client: registrieren, Login mit CSRF-Token, `/oauth2/authorize` mit PKCE, Code aus dem
  Redirect lesen, Token holen. Kein Refresh-Token, `expires_in` etwa 8 Stunden, `/mcp` antwortet mit `200`.
- Token für eine andere Ressource (`resource=http://example.org/andere`): `401` mit `invalid_token`.
- Token, das über `localhost` geholt wurde (anderer Issuer): `401` mit `invalid_token`.
- Login-Session ohne Bearer-Token: `/mcp` antwortet mit `401`.
- `/oauth2/authorize` ohne PKCE oder mit `code_challenge_method=plain`: Redirect mit `error=invalid_request`, ohne Code.
- Falsches Passwort: Redirect auf `/login?error`.
- Der bestehende MCP-Integrationstest (`HttpClientStreamableHttpTransport`) läuft mit Token über alle vier Tools.

### Manuelle Prüfung

Einmal mit Claude Code: Server einbinden, im Browser anmelden, ein Tool aufrufen. Das Ergebnis wird berichtet.

## Doku

README:

- Abschnitt „Sicherheit“ neu schreiben.
- `NOTES_AUTH_USER`, `NOTES_AUTH_PASSWORD` und `NOTES_AUTH_ISSUER` in die Tabelle der Einstellungen aufnehmen.
- Einrichtung in Claude Code beschreiben: unveränderter `claude mcp add`-Befehl, erster Login im Browser,
  Neuanmeldung über `/mcp` nach Ablauf des Tokens oder nach einem Server-Neustart.

## Nicht Teil dieser Änderung

- Persistente Schlüssel oder Clients
- Refresh-Tokens
- Mehrere Benutzer oder Notizen pro Benutzer
- Externer Identity Provider
- Scopes zur Unterscheidung von Lese- und Schreibrechten
