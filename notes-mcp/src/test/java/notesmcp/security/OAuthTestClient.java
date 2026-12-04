package notesmcp.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.CookieManager;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

/**
 * Spielt im Test den OAuth-Flow durch, den Claude Code ausführt: Registrierung, Login, Autorisierung mit PKCE,
 * Token-Abruf. Folgt keinen Redirects und hält die Session per Cookie.
 */
public class OAuthTestClient {

    public static final String REDIRECT_URI = "http://localhost:54321/callback";

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Pattern CSRF = Pattern.compile("name=\"_csrf\"[^>]*value=\"([^\"]+)\"");

    private final String baseUrl;
    private final HttpClient http;

    public OAuthTestClient(int port) {
        this("http://127.0.0.1:" + port);
    }

    /** Alle Anfragen gehen an {@code baseUrl}, etwa {@code http://localhost:<port>} für einen anderen Issuer. */
    public OAuthTestClient(String baseUrl) {
        this.baseUrl = baseUrl;
        this.http = HttpClient.newBuilder()
                .cookieHandler(new CookieManager())
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** Der HTTP-Client mit den Cookies dieses Flows, etwa der Login-Session. */
    public HttpClient http() {
        return http;
    }

    /** Ganzer Flow bis zum Access-Token. {@code resource} darf {@code null} sein. */
    public static String accessToken(int port, String user, String password, String resource) throws Exception {
        Map<String, Object> token = new OAuthTestClient(port).authorize(user, password, resource);
        return (String) token.get("access_token");
    }

    public HttpResponse<String> register(String json) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create(baseUrl + "/oauth2/register"))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build(), HttpResponse.BodyHandlers.ofString());
    }

    public String registerPublicClient() throws Exception {
        var response = register("""
                {"client_name":"test","redirect_uris":["%s"],"grant_types":["authorization_code","refresh_token"],
                 "response_types":["code"],"token_endpoint_auth_method":"none"}""".formatted(REDIRECT_URI));
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return (String) json(response.body()).get("client_id");
    }

    /** Liefert die Antwort des Token-Endpunkts als Map. */
    public Map<String, Object> authorize(String user, String password, String resource) throws Exception {
        String clientId = registerPublicClient();
        String verifier = randomUrlSafe(32);
        String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));

        var authorizeParams = new LinkedHashMap<String, String>();
        authorizeParams.put("response_type", "code");
        authorizeParams.put("client_id", clientId);
        authorizeParams.put("redirect_uri", REDIRECT_URI);
        authorizeParams.put("code_challenge", challenge);
        authorizeParams.put("code_challenge_method", "S256");
        authorizeParams.put("state", "xyz");
        if (resource != null) {
            authorizeParams.put("resource", resource);
        }
        var toLogin = get(baseUrl + "/oauth2/authorize?" + form(authorizeParams));
        assertThat(toLogin.statusCode()).as(toLogin.body()).isEqualTo(302);
        assertThat(location(toLogin)).endsWith("/login");

        var loggedIn = login(user, password);
        assertThat(location(loggedIn)).as("Login erfolgreich").doesNotContain("error");

        var callback = get(absolute(location(loggedIn)));
        assertThat(callback.statusCode()).as(callback.body()).isEqualTo(302);
        URI redirect = URI.create(location(callback));
        assertThat(redirect.toString()).startsWith(REDIRECT_URI);
        Map<String, String> query = parseQuery(redirect.getRawQuery());
        assertThat(query).containsEntry("state", "xyz").containsKey("code");

        var tokenParams = new LinkedHashMap<String, String>();
        tokenParams.put("grant_type", "authorization_code");
        tokenParams.put("code", query.get("code"));
        tokenParams.put("redirect_uri", REDIRECT_URI);
        tokenParams.put("client_id", clientId);
        tokenParams.put("code_verifier", verifier);
        if (resource != null) {
            tokenParams.put("resource", resource);
        }
        var token = post(baseUrl + "/oauth2/token", tokenParams);
        assertThat(token.statusCode()).as(token.body()).isEqualTo(200);
        return json(token.body());
    }

    /** Lädt das Login-Formular und schickt es ab. Liefert die Antwort auf den POST (ein Redirect). */
    public HttpResponse<String> login(String user, String password) throws Exception {
        var loginPage = get(baseUrl + "/login");
        var matcher = CSRF.matcher(loginPage.body());
        assertThat(matcher.find()).as("CSRF-Token im Login-Formular").isTrue();
        var response = post(baseUrl + "/login", Map.of("username", user, "password", password, "_csrf", matcher.group(1)));
        assertThat(response.statusCode()).isEqualTo(302);
        return response;
    }

    public HttpResponse<String> get(String url) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create(url)).header("Accept", "text/html").GET().build(),
                HttpResponse.BodyHandlers.ofString());
    }

    private HttpResponse<String> post(String url, Map<String, String> params) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create(url))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .header("Accept", "text/html,application/json")
                .POST(HttpRequest.BodyPublishers.ofString(form(params)))
                .build(), HttpResponse.BodyHandlers.ofString());
    }

    private String absolute(String location) {
        return location.startsWith("http") ? location : baseUrl + location;
    }

    public static String location(HttpResponse<?> response) {
        return response.headers().firstValue("Location").orElseThrow();
    }

    public static String form(Map<String, String> params) {
        return params.entrySet().stream()
                .map(e -> URLEncoder.encode(e.getKey(), StandardCharsets.UTF_8) + "="
                        + URLEncoder.encode(e.getValue(), StandardCharsets.UTF_8))
                .collect(Collectors.joining("&"));
    }

    private static Map<String, String> parseQuery(String rawQuery) {
        var result = new LinkedHashMap<String, String>();
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            result.put(URLDecoder.decode(pair.substring(0, eq), StandardCharsets.UTF_8),
                    URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8));
        }
        return result;
    }

    public static Map<String, Object> json(String body) {
        return JSON.readValue(body, new TypeReference<>() {});
    }

    private static String randomUrlSafe(int bytes) {
        byte[] buffer = new byte[bytes];
        new SecureRandom().nextBytes(buffer);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(buffer);
    }
}
