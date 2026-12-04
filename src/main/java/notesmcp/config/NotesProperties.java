package notesmcp.config;

import java.nio.file.Path;
import java.util.List;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param file           Pfad der Notizdatei. Ein führendes {@code ~} steht für das Home-Verzeichnis.
 * @param allowedOrigins Origins (Schema und Host, Port beliebig), die der {@link OriginCheckFilter} durchlässt.
 */
@ConfigurationProperties("notes")
public record NotesProperties(String file, List<String> allowedOrigins) {

    static final String DEFAULT_FILE = "~/.notes-mcp/notes.json";
    static final List<String> DEFAULT_ORIGINS = List.of("http://localhost", "http://127.0.0.1");

    public NotesProperties {
        file = file == null || file.isBlank() ? DEFAULT_FILE : file.strip();
        allowedOrigins = allowedOrigins == null || allowedOrigins.isEmpty() ? DEFAULT_ORIGINS : List.copyOf(allowedOrigins);
    }

    public Path resolvedFile() {
        String home = System.getProperty("user.home");
        String path = file;
        if (path.equals("~")) {
            path = home;
        } else if (path.startsWith("~/") || path.startsWith("~\\")) {
            path = home + path.substring(1);
        }
        return Path.of(path).toAbsolutePath().normalize();
    }
}
