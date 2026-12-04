package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.CookieManager;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class OAuthFlowIntegrationTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("notes.file", () -> tempDir.resolve("notes.json").toString());
        registry.add("notes.auth.user", () -> "anna");
        registry.add("notes.auth.password", () -> "geheim");
    }

    @LocalServerPort
    int port;

    private String base() {
        return "http://127.0.0.1:" + port;
    }

    private HttpResponse<String> postInitialize(String bearer) throws Exception {
        try (var http = HttpClient.newHttpClient()) {
            return postInitialize(http, bearer);
        }
    }

    private HttpResponse<String> postInitialize(HttpClient http, String bearer) throws Exception {
        var builder = HttpRequest.newBuilder(URI.create(base() + "/mcp"))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString("""
                        {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",
                         "capabilities":{},"clientInfo":{"name":"test","version":"1"}}}"""));
        if (bearer != null) {
            builder.header("Authorization", "Bearer " + bearer);
        }
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> get(String path) throws Exception {
        try (var http = HttpClient.newHttpClient()) {
            return http.send(HttpRequest.newBuilder(URI.create(base() + path)).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
        }
    }

    @Test
    void mcpOhneTokenLiefert401MitResourceMetadata() throws Exception {
        var response = postInitialize(null);

        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("WWW-Authenticate")).hasValue(
                "Bearer resource_metadata=\"" + base() + "/.well-known/oauth-protected-resource\"");
    }

    @Test
    void protectedResourceMetadataVerweistAufAuthorizationServer() throws Exception {
        var response = get("/.well-known/oauth-protected-resource");

        assertThat(response.statusCode()).isEqualTo(200);
        var metadata = OAuthTestClient.json(response.body());
        assertThat(metadata).containsEntry("resource", base() + "/mcp")
                .containsEntry("authorization_servers", List.of(base()));
        assertThat(metadata.getOrDefault("tls_client_certificate_bound_access_tokens", false)).isEqualTo(false);
    }

    @Test
    void authorizationServerMetadataNenntRegistrierungUndPkce() throws Exception {
        var response = get("/.well-known/oauth-authorization-server");

        assertThat(response.statusCode()).isEqualTo(200);
        var metadata = OAuthTestClient.json(response.body());
        assertThat(metadata).containsEntry("issuer", base())
                .containsEntry("registration_endpoint", base() + "/oauth2/register")
                .containsEntry("code_challenge_methods_supported", List.of("S256"))
                .containsEntry("token_endpoint_auth_methods_supported", List.of("none"))
                .containsEntry("grant_types_supported", List.of("authorization_code"))
                .doesNotContainKeys("revocation_endpoint", "revocation_endpoint_auth_methods_supported",
                        "introspection_endpoint", "introspection_endpoint_auth_methods_supported",
                        "dpop_signing_alg_values_supported");
    }

    @Test
    void registrierungMitFremderRedirectUriWirdAbgelehnt() throws Exception {
        var response = new OAuthTestClient(port).register("""
                {"redirect_uris":["https://evil.example/cb"],"grant_types":["authorization_code"],
                 "token_endpoint_auth_method":"none"}""");

        assertThat(response.statusCode()).isEqualTo(400);
        assertThat(OAuthTestClient.json(response.body())).containsEntry("error", "invalid_redirect_uri");
    }

    @Test
    void registrierungOhneAuthMethodeWirdAbgelehnt() throws Exception {
        var response = new OAuthTestClient(port).register("""
                {"redirect_uris":["http://127.0.0.1/cb"]}""");

        assertThat(response.statusCode()).as(response.body()).isEqualTo(400);
        assertThat(OAuthTestClient.json(response.body())).containsEntry("error", "invalid_client_metadata");
    }

    @Test
    void ganzerFlowLiefertTokenFuerMcp() throws Exception {
        var token = new OAuthTestClient(port).authorize("anna", "geheim", base() + "/mcp");

        assertThat(token).doesNotContainKey("refresh_token");
        assertThat(((Number) token.get("expires_in")).longValue()).isBetween(28_000L, 28_800L);
        assertThat(postInitialize((String) token.get("access_token")).statusCode()).isEqualTo(200);
    }

    @Test
    void flowOhneResourceParameterLiefertTokenFuerMcp() throws Exception {
        String token = OAuthTestClient.accessToken(port, "anna", "geheim", null);

        assertThat(postInitialize(token).statusCode()).isEqualTo(200);
    }

    @Test
    void tokenFuerAndereRessourceWirdAbgelehnt() throws Exception {
        String token = OAuthTestClient.accessToken(port, "anna", "geheim", "http://example.org/andere");

        var response = postInitialize(token);

        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("WWW-Authenticate").orElseThrow())
                .contains("error=\"invalid_token\"").contains("resource_metadata=");
    }

    @Test
    void tokenMitFremdemIssuerWirdAbgelehnt() throws Exception {
        // Über localhost geholt: der Issuer wird aus der Anfrage-URL abgeleitet und lautet http://localhost:<port>.
        var token = new OAuthTestClient("http://localhost:" + port).authorize("anna", "geheim", null);
        String accessToken = (String) token.get("access_token");
        var claims = OAuthTestClient.json(new String(Base64.getUrlDecoder().decode(accessToken.split("\\.")[1]),
                StandardCharsets.UTF_8));
        assertThat(claims).containsEntry("iss", "http://localhost:" + port)
                .containsEntry("aud", base() + "/mcp");

        var response = postInitialize(accessToken);

        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(response.headers().firstValue("WWW-Authenticate").orElseThrow()).contains("error=\"invalid_token\"");
    }

    @Test
    void loginSessionAlleinReichtNichtFuerMcp() throws Exception {
        var client = new OAuthTestClient(port);
        client.login("anna", "geheim");
        var cookies = ((CookieManager) client.http().cookieHandler().orElseThrow()).getCookieStore().getCookies();
        assertThat(cookies).as("Login-Session vorhanden").extracting(HttpCookie::getName).contains("JSESSIONID");

        var response = postInitialize(client.http(), null);

        assertThat(response.statusCode()).isEqualTo(401);
    }

    @ParameterizedTest
    @MethodSource("authorizeOhneS256")
    void authorizeOhnePkceMitS256WirdAbgelehnt(Map<String, String> pkceParams) throws Exception {
        var client = new OAuthTestClient(port);
        String clientId = client.registerPublicClient();
        client.login("anna", "geheim");
        var params = new LinkedHashMap<String, String>();
        params.put("response_type", "code");
        params.put("client_id", clientId);
        params.put("redirect_uri", OAuthTestClient.REDIRECT_URI);
        params.put("state", "xyz");
        params.putAll(pkceParams);

        var response = client.get(base() + "/oauth2/authorize?" + OAuthTestClient.form(params));

        assertThat(response.statusCode()).as(response.body()).isEqualTo(302);
        String location = OAuthTestClient.location(response);
        assertThat(location).startsWith(OAuthTestClient.REDIRECT_URI).contains("error=invalid_request")
                .doesNotContain("code=");
    }

    static Stream<Map<String, String>> authorizeOhneS256() {
        return Stream.of(Map.of(), Map.of("code_challenge", "abc", "code_challenge_method", "plain"));
    }

    @Test
    void ungueltigesTokenWirdAbgelehnt() throws Exception {
        assertThat(postInitialize("kein.gueltiges.token").statusCode()).isEqualTo(401);
    }

    @Test
    void falschesPasswortFuehrtZurueckZumLogin() throws Exception {
        var response = new OAuthTestClient(port).login("anna", "falsch");

        assertThat(OAuthTestClient.location(response)).endsWith("/login?error");
    }
}
