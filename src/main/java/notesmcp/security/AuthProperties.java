package notesmcp.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param user     Benutzername für das Login-Formular. Default: Systemproperty {@code user.name}.
 * @param password Passwort für das Login-Formular. Pflicht.
 * @param issuer   Issuer-URL des eingebetteten Authorization Servers. Default: {@code http://127.0.0.1:<port>}.
 */
@ConfigurationProperties("notes.auth")
public record AuthProperties(String user, String password, String issuer) {

    public AuthProperties {
        if (password == null || password.isBlank()) {
            throw new IllegalArgumentException(
                    "Kein Passwort konfiguriert. Setze die Umgebungsvariable NOTES_AUTH_PASSWORD.");
        }
        user = user == null || user.isBlank() ? System.getProperty("user.name") : user.strip();
        issuer = issuer == null || issuer.isBlank() ? null : stripTrailingSlash(issuer.strip());
    }

    private static String stripTrailingSlash(String url) {
        return url.endsWith("/") ? url.substring(0, url.length() - 1) : url;
    }
}
