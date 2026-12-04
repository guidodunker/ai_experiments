package notesmcp.mcp;

import java.util.List;

import notesmcp.note.Note;
import notesmcp.note.NoteService;
import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpTool.McpAnnotations;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

/**
 * MCP-Tools des Notizen-Servers. Die Methoden delegieren nur an {@link NoteService}; Fehler (z.&nbsp;B. unbekannte
 * ID, leerer Titel) werden als Exceptions geworfen und kommen beim Client als Tool-Fehler an.
 */
@Component
public class NotesTools {

    private final NoteService service;

    public NotesTools(NoteService service) {
        this.service = service;
    }

    @McpTool(name = "add_note", description = "Legt eine neue Notiz an und gibt sie mit ID und Erstellungszeitpunkt zurück.",
            annotations = @McpAnnotations(title = "Notiz anlegen", readOnlyHint = false, destructiveHint = false,
                    idempotentHint = false, openWorldHint = false))
    public Note addNote(
            @McpToolParam(description = "Titel der Notiz, darf nicht leer sein", required = true) String titel,
            @McpToolParam(description = "Inhalt der Notiz", required = true) String text,
            @McpToolParam(description = "Optionale Schlagwörter", required = false) List<String> tags) {
        return service.add(titel, text, tags);
    }

    @McpTool(name = "list_notes", description = "Listet alle Notizen auf, neueste zuerst.",
            annotations = @McpAnnotations(title = "Notizen auflisten", readOnlyHint = true, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    public List<Note> listNotes() {
        return service.list();
    }

    @McpTool(name = "search_notes",
            description = "Sucht Notizen, deren Titel, Text oder Tags den Suchbegriff enthalten "
                    + "(Teilstring, Groß-/Kleinschreibung egal). Neueste zuerst.",
            annotations = @McpAnnotations(title = "Notizen durchsuchen", readOnlyHint = true, destructiveHint = false,
                    idempotentHint = true, openWorldHint = false))
    public List<Note> searchNotes(
            @McpToolParam(description = "Suchbegriff, darf nicht leer sein", required = true) String query) {
        return service.search(query);
    }

    @McpTool(name = "delete_note", description = "Löscht die Notiz mit der angegebenen ID endgültig.",
            annotations = @McpAnnotations(title = "Notiz löschen", readOnlyHint = false, destructiveHint = true,
                    idempotentHint = false, openWorldHint = false))
    public String deleteNote(@McpToolParam(description = "ID der zu löschenden Notiz", required = true) String id) {
        service.delete(id);
        return "Notiz " + id + " gelöscht.";
    }
}
