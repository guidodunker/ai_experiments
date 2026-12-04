package notesmcp.note;

public class NoteNotFoundException extends RuntimeException {

    public NoteNotFoundException(String id) {
        super("Keine Notiz mit der ID '" + id + "' gefunden.");
    }
}
