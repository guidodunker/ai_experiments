package notesmcp.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;

class NotesPropertiesTest {

    private static final String HOME = System.getProperty("user.home");

    @Test
    void tildeWirdZumHomeVerzeichnisAufgeloest() {
        var props = new NotesProperties("~/.notes-mcp/notes.json", List.of());

        assertThat(props.resolvedFile()).isEqualTo(Path.of(HOME, ".notes-mcp", "notes.json").toAbsolutePath());
    }

    @Test
    void absoluterPfadBleibtUnveraendert() {
        var absolute = Path.of(HOME, "x", "notes.json").toAbsolutePath();
        var props = new NotesProperties(absolute.toString(), List.of());

        assertThat(props.resolvedFile()).isEqualTo(absolute);
    }

    @Test
    void ohneAngabenGeltenDefaults() {
        var props = new NotesProperties(null, null);

        assertThat(props.resolvedFile()).isEqualTo(Path.of(HOME, ".notes-mcp", "notes.json").toAbsolutePath());
        assertThat(props.allowedOrigins()).containsExactly("http://localhost", "http://127.0.0.1");
    }
}
