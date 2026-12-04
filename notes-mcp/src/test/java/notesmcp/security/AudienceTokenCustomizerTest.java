package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.server.authorization.OAuth2Authorization;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.token.JwtEncodingContext;

class AudienceTokenCustomizerTest {

    private static final String MCP = "http://127.0.0.1:8080/mcp";

    private static final RegisteredClient CLIENT = RegisteredClient.withId("id")
            .clientId("client")
            .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
            .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
            .redirectUri("http://localhost:1/cb")
            .build();

    private final AudienceTokenCustomizer customizer = new AudienceTokenCustomizer(() -> MCP);

    private static OAuth2Authorization authorization(Map<String, Object> additionalParameters) {
        var request = OAuth2AuthorizationRequest.authorizationCode()
                .authorizationUri("http://127.0.0.1:8080/oauth2/authorize")
                .clientId("client")
                .additionalParameters(additionalParameters)
                .build();
        return OAuth2Authorization.withRegisteredClient(CLIENT)
                .principalName("anna")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .attribute(OAuth2AuthorizationRequest.class.getName(), request)
                .build();
    }

    private JwtClaimsSet customize(OAuth2TokenType type, OAuth2Authorization authorization) {
        var claims = JwtClaimsSet.builder().subject("anna");
        var context = JwtEncodingContext.with(JwsHeader.with(SignatureAlgorithm.RS256), claims)
                .registeredClient(CLIENT)
                .tokenType(type)
                .authorization(authorization)
                .build();
        customizer.customize(context);
        return claims.build();
    }

    @Test
    void audienceKommtAusDemResourceParameter() {
        var claims = customize(OAuth2TokenType.ACCESS_TOKEN,
                authorization(Map.of("resource", "http://example.org/andere")));

        assertThat(claims.getAudience()).containsExactly("http://example.org/andere");
    }

    @Test
    void ohneResourceParameterGiltDieMcpRessource() {
        var claims = customize(OAuth2TokenType.ACCESS_TOKEN, authorization(Map.of()));

        assertThat(claims.getAudience()).containsExactly(MCP);
    }

    @Test
    void mehrereResourceWerteNutzenDenErsten() {
        var claims = customize(OAuth2TokenType.ACCESS_TOKEN,
                authorization(Map.of("resource", new String[] {MCP, "http://example.org/x"})));

        assertThat(claims.getAudience()).containsExactly(MCP);
    }

    @Test
    void andereTokenTypenBleibenUnveraendert() {
        var claims = customize(new OAuth2TokenType("id_token"), authorization(Map.of()));

        assertThat(claims.getAudience()).isNull();
    }
}
