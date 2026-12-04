package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

class ServerUrlsTest {

    @Test
    void konfigurierterIssuerGiltSofort() {
        var urls = new ServerUrls("http://notes.local:9000");

        assertThat(urls.issuer()).isEqualTo("http://notes.local:9000");
        assertThat(urls.mcpResource()).isEqualTo("http://notes.local:9000/mcp");
    }

    @Test
    void konfigurierterIssuerBleibtNachStartErhalten() {
        var urls = new ServerUrls("http://notes.local:9000");

        urls.portKnown(8080);

        assertThat(urls.issuer()).isEqualTo("http://notes.local:9000");
    }

    @Test
    void ohneIssuerIstVorDemStartNichtsBekannt() {
        assertThatThrownBy(() -> new ServerUrls(null).issuer()).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void ohneIssuerGiltNachDemStartLoopbackMitPort() {
        var urls = new ServerUrls(null);

        urls.portKnown(8123);

        assertThat(urls.issuer()).isEqualTo("http://127.0.0.1:8123");
        assertThat(urls.mcpResource()).isEqualTo("http://127.0.0.1:8123/mcp");
    }
}
