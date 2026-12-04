package notesmcp.note;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class JsonFileNoteRepositoryTest {

    @TempDir
    Path tempDir;

    private static Note note(String titel) {
        return new Note(UUID.randomUUID().toString(), titel, "text zu " + titel, List.of("a", "b"),
                Instant.parse("2026-12-04T10:15:30Z"));
    }

    @Test
    void fehlendeDateiErgibtLeereListe() {
        var repo = new JsonFileNoteRepository(tempDir.resolve("notes.json"));

        assertThat(repo.findAll()).isEmpty();
        assertThat(tempDir.resolve("notes.json")).doesNotExist();
    }

    @Test
    void gespeicherteNotizWirdWiederGelesen() {
        var file = tempDir.resolve("notes.json");
        var original = note("Einkauf");

        new JsonFileNoteRepository(file).save(original);

        assertThat(new JsonFileNoteRepository(file).findAll()).containsExactly(original);
    }

    @Test
    void elternverzeichnisseWerdenAngelegt() {
        var file = tempDir.resolve("a/b/c/notes.json");

        new JsonFileNoteRepository(file).save(note("x"));

        assertThat(file).exists();
    }

    @Test
    void erstelltAmWirdAlsIsoStringGeschrieben() throws Exception {
        var file = tempDir.resolve("notes.json");

        new JsonFileNoteRepository(file).save(note("x"));

        assertThat(Files.readString(file)).contains("\"erstelltAm\"").contains("\"2026-12-04T10:15:30Z\"");
    }

    @Test
    void deleteEntferntNurDieGesuchteNotiz() {
        var repo = new JsonFileNoteRepository(tempDir.resolve("notes.json"));
        var eins = note("eins");
        var zwei = note("zwei");
        repo.save(eins);
        repo.save(zwei);

        assertThat(repo.deleteById(eins.id())).isTrue();
        assertThat(repo.deleteById("gibt-es-nicht")).isFalse();
        assertThat(repo.findAll()).containsExactly(zwei);
    }

    @Test
    void korrupteDateiWirftFehlerUndBleibtUnveraendert() throws Exception {
        var file = tempDir.resolve("notes.json");
        Files.writeString(file, "{ kaputt", StandardCharsets.UTF_8);
        var repo = new JsonFileNoteRepository(file);

        assertThatThrownBy(repo::findAll).isInstanceOf(NoteStorageException.class).hasMessageContaining(file.toString());
        assertThatThrownBy(() -> repo.save(note("x"))).isInstanceOf(NoteStorageException.class);
        assertThat(Files.readString(file)).isEqualTo("{ kaputt");
    }

    @Test
    void paralleleSaveAufrufeVerlierenKeineNotiz() throws Exception {
        var repo = new JsonFileNoteRepository(tempDir.resolve("notes.json"));
        ExecutorService pool = Executors.newFixedThreadPool(8);
        for (int i = 0; i < 50; i++) {
            int n = i;
            pool.submit(() -> repo.save(note("n" + n)));
        }
        pool.shutdown();
        assertThat(pool.awaitTermination(30, TimeUnit.SECONDS)).isTrue();

        assertThat(repo.findAll()).hasSize(50);
    }
}
