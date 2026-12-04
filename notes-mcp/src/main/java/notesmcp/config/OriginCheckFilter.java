package notesmcp.config;

import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.List;
import java.util.Locale;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Schutz gegen DNS-Rebinding: Anfragen mit einem {@code Origin}-Header werden nur durchgelassen, wenn Schema und Host
 * in der Allowlist stehen. Der Port spielt keine Rolle. Anfragen ohne {@code Origin} (z.&nbsp;B. von Claude Code)
 * werden durchgelassen.
 */
public class OriginCheckFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(OriginCheckFilter.class);

    private record SchemeHost(String scheme, String host) {}

    private final List<SchemeHost> allowed;

    public OriginCheckFilter(List<String> allowedOrigins) {
        this.allowed = allowedOrigins.stream().map(entry -> {
            SchemeHost sh = parse(entry);
            if (sh == null) {
                throw new IllegalArgumentException("Ungültiger Eintrag in notes.allowed-origins: " + entry);
            }
            return sh;
        }).toList();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String origin = request.getHeader(HttpHeaders.ORIGIN);
        if (origin == null || allowed.contains(parse(origin))) {
            chain.doFilter(request, response);
            return;
        }
        log.warn("Anfrage mit fremdem Origin abgelehnt: {} {} (Origin: {})", request.getMethod(),
                request.getRequestURI(), origin);
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType(MediaType.TEXT_PLAIN_VALUE);
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("Origin nicht erlaubt");
    }

    private static SchemeHost parse(String origin) {
        try {
            URI uri = new URI(origin.strip());
            if (uri.getScheme() == null || uri.getHost() == null) {
                return null;
            }
            return new SchemeHost(uri.getScheme().toLowerCase(Locale.ROOT), uri.getHost().toLowerCase(Locale.ROOT));
        } catch (URISyntaxException e) {
            return null;
        }
    }
}
