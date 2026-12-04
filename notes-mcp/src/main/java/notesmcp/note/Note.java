package notesmcp.note;

import java.time.Instant;
import java.util.List;

/**
 * Eine Notiz. Die Feldnamen sind zugleich die JSON-Feldnamen in der Datei und in den Tool-Antworten.
 */
public record Note(String id, String titel, String text, List<String> tags, Instant erstelltAm) {

    public Note {
        tags = tags == null ? List.of() : List.copyOf(tags);
        text = text == null ? "" : text;
    }
}
