package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class AuthPropertiesTest {

    @Test
    void ohnePasswortBrichtDerStartAb() {
        assertThatThrownBy(() -> new AuthProperties("anna", null, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("NOTES_AUTH_PASSWORD");
    }

    @Test
    void leeresPasswortBrichtDerStartAb() {
        assertThatThrownBy(() -> new AuthProperties("anna", "  ", null))
                .hasMessageContaining("NOTES_AUTH_PASSWORD");
    }

    @Test
    void ohneBenutzerGiltDerBetriebssystemBenutzer() {
        var props = new AuthProperties(" ", "geheim", null);

        assertThat(props.user()).isEqualTo(System.getProperty("user.name"));
    }

    @Test
    void ohneIssuerBleibtIssuerLeer() {
        assertThat(new AuthProperties("anna", "geheim", "").issuer()).isNull();
    }

    @Test
    void issuerVerliertAbschliessendenSchraegstrich() {
        assertThat(new AuthProperties("anna", "geheim", "http://127.0.0.1:9000/").issuer())
                .isEqualTo("http://127.0.0.1:9000");
    }
}
