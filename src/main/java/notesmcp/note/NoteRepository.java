package notesmcp.note;

import java.util.List;

public interface NoteRepository {

    List<Note> findAll();

    void save(Note note);

    /** @return {@code true}, wenn eine Notiz mit dieser ID existierte und gelöscht wurde. */
    boolean deleteById(String id);
}
