package notesmcp;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;

import io.modelcontextprotocol.client.McpClient;
import io.modelcontextprotocol.client.McpSyncClient;
import io.modelcontextprotocol.client.transport.HttpClientStreamableHttpTransport;
import io.modelcontextprotocol.spec.McpSchema.CallToolRequest;
import io.modelcontextprotocol.spec.McpSchema.CallToolResult;
import io.modelcontextprotocol.spec.McpSchema.TextContent;
import io.modelcontextprotocol.spec.McpSchema.Tool;
import notesmcp.security.OAuthTestClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class NotesMcpIntegrationTest {

    @TempDir
    static Path tempDir;

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("notes.file", () -> tempDir.resolve("notes.json").toString());
        registry.add("notes.auth.user", () -> "anna");
        registry.add("notes.auth.password", () -> "geheim");
    }

    @LocalServerPort
    int port;

    /** Ein Token für alle Tests der Klasse; der Server läuft für die ganze Klasse. */
    private static String accessToken;

    private McpSyncClient client;

    @BeforeEach
    void connect() throws Exception {
        if (accessToken == null) {
            accessToken = OAuthTestClient.accessToken(port, "anna", "geheim", null);
        }
        Files.deleteIfExists(tempDir.resolve("notes.json"));
        var transport = HttpClientStreamableHttpTransport.builder("http://127.0.0.1:" + port)
                .endpoint("/mcp")
                .requestBuilder(HttpRequest.newBuilder().header("Authorization", "Bearer " + accessToken))
                .build();
        client = McpClient.sync(transport).requestTimeout(Duration.ofSeconds(10)).build();
        client.initialize();
    }

    @AfterEach
    void close() {
        client.closeGracefully();
    }

    private CallToolResult call(String tool, Map<String, Object> args) {
        return client.callTool(new CallToolRequest(tool, args));
    }

    private static String text(CallToolResult result) {
        return ((TextContent) result.content().getFirst()).text();
    }

    private static List<Map<String, Object>> notes(CallToolResult result) {
        assertThat(result.isError()).as(text(result)).isNotEqualTo(Boolean.TRUE);
        return JSON.readValue(text(result), new TypeReference<>() {});
    }

    @Test
    void serverBietetGenauDieVierTools() {
        var tools = client.listTools().tools();

        assertThat(tools).extracting(Tool::name)
                .containsExactlyInAnyOrder("add_note", "list_notes", "search_notes", "delete_note");
        var add = tools.stream().filter(t -> t.name().equals("add_note")).findFirst().orElseThrow();
        assertThat(add.inputSchema().get("required")).asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.LIST)
                .contains("titel").doesNotContain("tags");
        var delete = tools.stream().filter(t -> t.name().equals("delete_note")).findFirst().orElseThrow();
        assertThat(delete.annotations().destructiveHint()).isTrue();
        var list = tools.stream().filter(t -> t.name().equals("list_notes")).findFirst().orElseThrow();
        assertThat(list.annotations().readOnlyHint()).isTrue();
    }

    @Test
    void addListSearchDeleteRoundtrip() throws Exception {
        var added = call("add_note", Map.of("titel", "MCP lernen", "text", "Streamable HTTP ausprobieren",
                "tags", List.of("java", "mcp")));
        assertThat(added.isError()).as(text(added)).isNotEqualTo(Boolean.TRUE);
        Map<String, Object> note = JSON.readValue(text(added), new TypeReference<>() {});
        String id = (String) note.get("id");
        assertThat(id).isNotBlank();
        assertThat(note).containsEntry("titel", "MCP lernen").containsEntry("tags", List.of("java", "mcp"));
        assertThat(note.get("erstelltAm")).isInstanceOf(String.class);

        call("add_note", Map.of("titel", "Einkauf", "text", "Milch"));

        assertThat(notes(call("list_notes", Map.of()))).hasSize(2);
        assertThat(notes(call("search_notes", Map.of("query", "STREAMABLE")))).extracting(n -> n.get("id"))
                .containsExactly(id);
        assertThat(notes(call("search_notes", Map.of("query", "mcp")))).hasSize(1);
        assertThat(Files.readString(tempDir.resolve("notes.json"))).contains("MCP lernen", "Einkauf");

        var deleted = call("delete_note", Map.of("id", id));
        assertThat(deleted.isError()).as(text(deleted)).isNotEqualTo(Boolean.TRUE);
        assertThat(notes(call("list_notes", Map.of()))).extracting(n -> n.get("titel")).containsExactly("Einkauf");
    }

    @Test
    void deleteMitUnbekannterIdLiefertToolFehler() {
        var result = call("delete_note", Map.of("id", "gibt-es-nicht"));

        assertThat(result.isError()).isTrue();
        assertThat(text(result)).contains("gibt-es-nicht");
    }

    @Test
    void addOhneTitelLiefertToolFehler() {
        var result = call("add_note", Map.of("titel", " ", "text", "x"));

        assertThat(result.isError()).isTrue();
    }

    @Test
    void fremderOriginBekommt403() throws Exception {
        assertThat(postInitialize("https://evil.example").statusCode()).isEqualTo(403);
    }

    @Test
    void lokalerOriginWirdAngenommen() throws Exception {
        assertThat(postInitialize("http://localhost:3000").statusCode()).isEqualTo(200);
    }

    private HttpResponse<String> postInitialize(String origin) throws Exception {
        String body = """
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",
                 "capabilities":{},"clientInfo":{"name":"test","version":"1"}}}""";
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/mcp"))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .header("Origin", origin)
                .header("Authorization", "Bearer " + accessToken)
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        try (var http = HttpClient.newHttpClient()) {
            return http.send(request, HttpResponse.BodyHandlers.ofString());
        }
    }
}
