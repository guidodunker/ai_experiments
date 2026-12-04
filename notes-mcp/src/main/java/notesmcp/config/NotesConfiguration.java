package notesmcp.config;

import java.time.Clock;

import notesmcp.note.JsonFileNoteRepository;
import notesmcp.note.NoteRepository;
import notesmcp.note.NoteService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

@Configuration(proxyBeanMethods = false)
public class NotesConfiguration {

    private static final Logger log = LoggerFactory.getLogger(NotesConfiguration.class);

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    NoteRepository noteRepository(NotesProperties properties) {
        var repository = new JsonFileNoteRepository(properties.resolvedFile());
        log.info("Notizdatei: {}", repository.file());
        return repository;
    }

    @Bean
    NoteService noteService(NoteRepository repository, Clock clock) {
        return new NoteService(repository, clock);
    }

    @Bean
    FilterRegistrationBean<OriginCheckFilter> originCheckFilter(NotesProperties properties) {
        var registration = new FilterRegistrationBean<>(new OriginCheckFilter(properties.allowedOrigins()));
        registration.addUrlPatterns("/*");
        registration.setOrder(Ordered.HIGHEST_PRECEDENCE);
        return registration;
    }
}
