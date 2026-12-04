package notesmcp.note;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class NoteServiceTest {

    private static final Instant START = Instant.parse("2026-12-04T08:00:00Z");

    @TempDir
    Path tempDir;

    private MutableClock clock;
    private NoteService service;

    @BeforeEach
    void setUp() {
        clock = new MutableClock(START);
        service = new NoteService(new JsonFileNoteRepository(tempDir.resolve("notes.json")), clock);
    }

    @Test
    void addSetztIdUndZeitstempel() {
        var note = service.add("Titel", "Text", List.of("x"));

        assertThat(note.id()).isNotBlank();
        assertThat(note.titel()).isEqualTo("Titel");
        assertThat(note.text()).isEqualTo("Text");
        assertThat(note.erstelltAm()).isEqualTo(START);
        assertThat(service.list()).containsExactly(note);
    }

    @Test
    void addVergibtEindeutigeIds() {
        var a = service.add("a", "", List.of());
        var b = service.add("b", "", List.of());

        assertThat(a.id()).isNotEqualTo(b.id());
    }

    @Test
    void addLehntLeerenTitelAb() {
        assertThatThrownBy(() -> service.add("  ", "Text", List.of())).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.add(null, "Text", List.of())).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void addTrimmtTitelUndErlaubtLeerenText() {
        var note = service.add("  Titel  ", null, null);

        assertThat(note.titel()).isEqualTo("Titel");
        assertThat(note.text()).isEmpty();
        assertThat(note.tags()).isEmpty();
    }

    @Test
    void tagsWerdenGetrimmtLeereEntferntUndDedupliziert() {
        var note = service.add("t", "", Arrays.asList(" java ", "", null, "mcp", "java", "  "));

        assertThat(note.tags()).containsExactly("java", "mcp");
    }

    @Test
    void listSortiertNeuesteZuerst() {
        var alt = service.add("alt", "", List.of());
        clock.advance(Duration.ofMinutes(1));
        var neu = service.add("neu", "", List.of());

        assertThat(service.list()).containsExactly(neu, alt);
    }

    @Test
    void searchFindetInTitelTextUndTagsOhneGrossKlein() {
        var imTitel = service.add("Spring Boot Notiz", "", List.of());
        clock.advance(Duration.ofMinutes(1));
        var imText = service.add("x", "Etwas über SPRING", List.of());
        clock.advance(Duration.ofMinutes(1));
        var imTag = service.add("y", "", List.of("springai"));
        service.add("z", "nichts", List.of("anderes"));

        assertThat(service.search("spring")).containsExactly(imTag, imText, imTitel);
    }

    @Test
    void searchOhneTrefferErgibtLeereListe() {
        service.add("a", "b", List.of("c"));

        assertThat(service.search("zzz")).isEmpty();
    }

    @Test
    void searchMitLeererQueryWirftFehler() {
        assertThatThrownBy(() -> service.search(" ")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.search(null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void deleteEntferntNotiz() {
        var note = service.add("a", "", List.of());

        service.delete(note.id());

        assertThat(service.list()).isEmpty();
    }

    @Test
    void deleteMitUnbekannterIdWirftNoteNotFound() {
        assertThatThrownBy(() -> service.delete("unbekannt"))
                .isInstanceOf(NoteNotFoundException.class)
                .hasMessageContaining("unbekannt");
    }

    @Test
    void zurueckgegebeneTagsSindUnveraenderlich() {
        var tags = new ArrayList<>(List.of("a"));
        var note = service.add("t", "", tags);
        tags.add("b");

        assertThat(note.tags()).containsExactly("a");
        assertThatThrownBy(() -> note.tags().add("c")).isInstanceOf(UnsupportedOperationException.class);
    }

    private static final class MutableClock extends Clock {
        private Instant now;

        MutableClock(Instant start) {
            this.now = start;
        }

        void advance(Duration d) {
            now = now.plus(d);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
