package notesmcp.security;

import java.util.List;
import java.util.function.Supplier;

import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.server.authorization.OAuth2Authorization;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.token.JwtEncodingContext;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenCustomizer;

/**
 * Setzt {@code aud} im Access-Token auf den {@code resource}-Parameter der Autorisierungsanfrage (RFC 8707), ohne
 * Parameter auf die MCP-Ressource.
 */
public class AudienceTokenCustomizer implements OAuth2TokenCustomizer<JwtEncodingContext> {

    static final String RESOURCE = "resource";

    private final Supplier<String> defaultResource;

    public AudienceTokenCustomizer(Supplier<String> defaultResource) {
        this.defaultResource = defaultResource;
    }

    @Override
    public void customize(JwtEncodingContext context) {
        if (!OAuth2TokenType.ACCESS_TOKEN.equals(context.getTokenType())) {
            return;
        }
        String requested = requestedResource(context.getAuthorization());
        context.getClaims().audience(List.of(requested != null ? requested : defaultResource.get()));
    }

    static String requestedResource(OAuth2Authorization authorization) {
        if (authorization == null) {
            return null;
        }
        OAuth2AuthorizationRequest request = authorization.getAttribute(OAuth2AuthorizationRequest.class.getName());
        if (request == null) {
            return null;
        }
        Object value = request.getAdditionalParameters().get(RESOURCE);
        if (value instanceof String[] values) {
            value = values.length > 0 ? values[0] : null;
        }
        return value instanceof String s && !s.isBlank() ? s : null;
    }
}
