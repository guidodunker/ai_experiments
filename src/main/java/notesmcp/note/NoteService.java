package notesmcp.note;

import java.time.Clock;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

public class NoteService {

    private static final Comparator<Note> NEUESTE_ZUERST = Comparator.comparing(Note::erstelltAm).reversed();

    private final NoteRepository repository;
    private final Clock clock;

    public NoteService(NoteRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    public Note add(String titel, String text, Collection<String> tags) {
        if (titel == null || titel.isBlank()) {
            throw new IllegalArgumentException("Der Titel darf nicht leer sein.");
        }
        var note = new Note(UUID.randomUUID().toString(), titel.strip(), text, normalize(tags), clock.instant());
        repository.save(note);
        return note;
    }

    public List<Note> list() {
        return repository.findAll().stream().sorted(NEUESTE_ZUERST).toList();
    }

    public List<Note> search(String query) {
        if (query == null || query.isBlank()) {
            throw new IllegalArgumentException("Die Suchanfrage darf nicht leer sein.");
        }
        String q = query.strip().toLowerCase(Locale.ROOT);
        return repository.findAll().stream().filter(n -> matches(n, q)).sorted(NEUESTE_ZUERST).toList();
    }

    public void delete(String id) {
        if (id == null || !repository.deleteById(id)) {
            throw new NoteNotFoundException(id);
        }
    }

    private static boolean matches(Note note, String q) {
        return contains(note.titel(), q) || contains(note.text(), q) || note.tags().stream().anyMatch(t -> contains(t, q));
    }

    private static boolean contains(String value, String q) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(q);
    }

    private static List<String> normalize(Collection<String> tags) {
        if (tags == null) {
            return List.of();
        }
        var result = new LinkedHashSet<String>();
        tags.stream().filter(Objects::nonNull).map(String::strip).filter(t -> !t.isEmpty()).forEach(result::add);
        return List.copyOf(result);
    }
}
