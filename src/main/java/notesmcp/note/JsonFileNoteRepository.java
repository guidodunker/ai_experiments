package notesmcp.note;

import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.locks.ReadWriteLock;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.function.Supplier;

import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.SerializationFeature;
import tools.jackson.databind.cfg.DateTimeFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * Speichert alle Notizen als JSON-Array in einer Datei.
 *
 * <p>Jeder Aufruf liest die Datei neu, damit manuelle Änderungen sichtbar bleiben. Schreiben läuft über eine
 * temporäre Datei im selben Verzeichnis und ein atomares Umbenennen. Eine unlesbare Datei wird nie überschrieben.
 *
 * <p>Der {@link JsonMapper} ist bewusst ein eigener und nicht der von Spring Boot: Das Dateiformat soll nicht von
 * {@code spring.jackson.*}-Einstellungen abhängen.
 */
public class JsonFileNoteRepository implements NoteRepository {

    private static final TypeReference<List<Note>> NOTE_LIST = new TypeReference<>() {};

    private final Path file;
    private final JsonMapper mapper;
    private final ReadWriteLock lock = new ReentrantReadWriteLock();

    public JsonFileNoteRepository(Path file) {
        this.file = file.toAbsolutePath();
        this.mapper = JsonMapper.builder()
                .disable(DateTimeFeature.WRITE_DATES_AS_TIMESTAMPS)
                .enable(SerializationFeature.INDENT_OUTPUT)
                .build();
    }

    public Path file() {
        return file;
    }

    @Override
    public List<Note> findAll() {
        return withLock(false, this::read);
    }

    @Override
    public void save(Note note) {
        withLock(true, () -> {
            var notes = new ArrayList<>(read());
            notes.removeIf(n -> n.id().equals(note.id()));
            notes.add(note);
            write(notes);
            return null;
        });
    }

    @Override
    public boolean deleteById(String id) {
        return withLock(true, () -> {
            var notes = new ArrayList<>(read());
            boolean removed = notes.removeIf(n -> n.id().equals(id));
            if (removed) {
                write(notes);
            }
            return removed;
        });
    }

    private <T> T withLock(boolean write, Supplier<T> action) {
        var l = write ? lock.writeLock() : lock.readLock();
        l.lock();
        try {
            return action.get();
        } finally {
            l.unlock();
        }
    }

    private List<Note> read() {
        if (!Files.exists(file)) {
            return List.of();
        }
        try {
            List<Note> notes = mapper.readValue(file, NOTE_LIST);
            return notes == null ? List.of() : List.copyOf(notes);
        } catch (JacksonException e) {
            throw new NoteStorageException("Notizdatei " + file + " ist nicht lesbar: " + e.getOriginalMessage(), e);
        }
    }

    private void write(List<Note> notes) {
        Path dir = file.getParent();
        Path tmp = null;
        try {
            Files.createDirectories(dir);
            tmp = Files.createTempFile(dir, file.getFileName().toString(), ".tmp");
            mapper.writeValue(tmp, notes);
            try {
                Files.move(tmp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException | JacksonException e) {
            throw new NoteStorageException("Notizdatei " + file + " konnte nicht geschrieben werden", e);
        } finally {
            if (tmp != null) {
                try {
                    Files.deleteIfExists(tmp);
                } catch (IOException ignored) {
                    // Aufräumen ist best effort
                }
            }
        }
    }
}
