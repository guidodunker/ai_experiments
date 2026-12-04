package notesmcp.security;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Collection;
import java.util.Set;
import java.util.function.Consumer;

import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.server.authorization.OAuth2ClientRegistration;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationContext;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationToken;

/**
 * Prüft dynamische Client-Registrierungen: Redirect-URIs nur auf {@code http://localhost} oder
 * {@code http://127.0.0.1} ohne Fragment, Grant Types nur {@code authorization_code} und {@code refresh_token}.
 * {@code refresh_token} darf angefragt werden, ausgestellt wird er für öffentliche Clients trotzdem nicht.
 * Nur öffentliche Clients: {@code token_endpoint_auth_method} muss {@code none} sein. Fehlt die Angabe, gilt nach
 * RFC 7591 {@code client_secret_basic}, deshalb wird auch eine Registrierung ohne Auth-Methode abgelehnt.
 */
public class LoopbackClientRegistrationValidator implements Consumer<OAuth2ClientRegistrationAuthenticationContext> {

    static final String INVALID_REDIRECT_URI = "invalid_redirect_uri";
    static final String INVALID_CLIENT_METADATA = "invalid_client_metadata";

    private static final Set<String> LOOPBACK_HOSTS = Set.of("localhost", "127.0.0.1");
    private static final Set<String> ALLOWED_GRANT_TYPES = Set.of(
            AuthorizationGrantType.AUTHORIZATION_CODE.getValue(), AuthorizationGrantType.REFRESH_TOKEN.getValue());

    @Override
    public void accept(OAuth2ClientRegistrationAuthenticationContext context) {
        OAuth2ClientRegistrationAuthenticationToken authentication = context.getAuthentication();
        validate(authentication.getClientRegistration());
    }

    void validate(OAuth2ClientRegistration registration) {
        var redirectUris = registration.getRedirectUris();
        if (redirectUris == null || redirectUris.isEmpty()) {
            throw error(INVALID_REDIRECT_URI, "redirect_uris fehlt");
        }
        redirectUris.forEach(LoopbackClientRegistrationValidator::validateRedirectUri);
        Collection<String> grantTypes = registration.getGrantTypes();
        if (grantTypes != null && !ALLOWED_GRANT_TYPES.containsAll(grantTypes)) {
            throw error(INVALID_CLIENT_METADATA, "Erlaubt sind nur authorization_code und refresh_token");
        }
        // Fehlt die Angabe, gilt nach RFC 7591 client_secret_basic. Daher auch null ablehnen.
        if (!ClientAuthenticationMethod.NONE.getValue().equals(registration.getTokenEndpointAuthenticationMethod())) {
            throw error(INVALID_CLIENT_METADATA, "Erlaubt sind nur öffentliche Clients (token_endpoint_auth_method none)");
        }
    }

    static void validateRedirectUri(String redirectUri) {
        URI uri;
        try {
            uri = new URI(redirectUri);
        } catch (URISyntaxException e) {
            throw error(INVALID_REDIRECT_URI, "Ungültige redirect_uri: " + redirectUri);
        }
        if (!"http".equals(uri.getScheme()) || uri.getHost() == null || !LOOPBACK_HOSTS.contains(uri.getHost())
                || uri.getRawFragment() != null) {
            throw error(INVALID_REDIRECT_URI,
                    "redirect_uri muss http://localhost oder http://127.0.0.1 ohne Fragment sein: " + redirectUri);
        }
    }

    private static OAuth2AuthenticationException error(String code, String description) {
        return new OAuth2AuthenticationException(new OAuth2Error(code, description, null));
    }
}
