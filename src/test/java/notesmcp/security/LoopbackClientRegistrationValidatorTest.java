package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.server.authorization.OAuth2ClientRegistration;

class LoopbackClientRegistrationValidatorTest {

    private final LoopbackClientRegistrationValidator validator = new LoopbackClientRegistrationValidator();

    private static OAuth2ClientRegistration.Builder registration(String redirectUri) {
        return OAuth2ClientRegistration.builder().redirectUri(redirectUri).grantType("authorization_code")
                .tokenEndpointAuthenticationMethod("none");
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://localhost:1234/callback", "http://127.0.0.1:1234/callback", "http://localhost/cb"})
    void loopbackUrisWerdenAngenommen(String uri) {
        assertThatCode(() -> validator.validate(registration(uri).build())).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://localhost:1234/callback", "http://evil.example/cb", "http://localhost.evil.example/cb",
            "http://localhost:1234/callback#frag", "kein uri", "myapp://callback"})
    void andereUrisWerdenAbgelehnt(String uri) {
        assertThatThrownBy(() -> validator.validate(registration(uri).build()))
                .isInstanceOfSatisfying(OAuth2AuthenticationException.class,
                        e -> assertThat(e.getError().getErrorCode()).isEqualTo("invalid_redirect_uri"));
    }

    @Test
    void refreshTokenGrantDarfAngefragtWerden() {
        var withRefresh = registration("http://localhost:1/cb").grantType("refresh_token").build();

        assertThatCode(() -> validator.validate(withRefresh)).doesNotThrowAnyException();
    }

    @Test
    void andereGrantTypesWerdenAbgelehnt() {
        var clientCredentials = registration("http://localhost:1/cb").grantType("client_credentials").build();

        assertThatThrownBy(() -> validator.validate(clientCredentials))
                .isInstanceOfSatisfying(OAuth2AuthenticationException.class,
                        e -> assertThat(e.getError().getErrorCode()).isEqualTo("invalid_client_metadata"));
    }

    @Test
    void registrierungOhneAuthMethodeWirdAbgelehnt() {
        var ohneAuthMethode = OAuth2ClientRegistration.builder().redirectUri("http://localhost:1/cb")
                .grantType("authorization_code").build();

        assertThatThrownBy(() -> validator.validate(ohneAuthMethode))
                .isInstanceOfSatisfying(OAuth2AuthenticationException.class,
                        e -> assertThat(e.getError().getErrorCode()).isEqualTo("invalid_client_metadata"));
    }

    @Test
    void vertraulicheAuthMethodeWirdAbgelehnt() {
        var clientSecretBasic = registration("http://localhost:1/cb")
                .tokenEndpointAuthenticationMethod("client_secret_basic").build();

        assertThatThrownBy(() -> validator.validate(clientSecretBasic))
                .isInstanceOfSatisfying(OAuth2AuthenticationException.class,
                        e -> assertThat(e.getError().getErrorCode()).isEqualTo("invalid_client_metadata"));
    }
}
