package notesmcp.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class OriginCheckFilterTest {

    private final OriginCheckFilter filter = new OriginCheckFilter(List.of("http://localhost", "http://127.0.0.1"));

    private MockFilterChain run(String origin, MockHttpServletResponse response) throws Exception {
        var request = new MockHttpServletRequest("POST", "/mcp");
        if (origin != null) {
            request.addHeader("Origin", origin);
        }
        var chain = new MockFilterChain();
        filter.doFilter(request, response, chain);
        return chain;
    }

    @Test
    void ohneOriginWirdDurchgelassen() throws Exception {
        var response = new MockHttpServletResponse();

        var chain = run(null, response);

        assertThat(chain.getRequest()).isNotNull();
        assertThat(response.getStatus()).isEqualTo(200);
    }

    @ParameterizedTest
    @ValueSource(strings = {"http://localhost", "http://localhost:3000", "http://127.0.0.1", "http://127.0.0.1:8080",
            "HTTP://LOCALHOST:5173"})
    void erlaubteOriginsWerdenDurchgelassen(String origin) throws Exception {
        var response = new MockHttpServletResponse();

        var chain = run(origin, response);

        assertThat(chain.getRequest()).isNotNull();
        assertThat(response.getStatus()).isEqualTo(200);
    }

    @ParameterizedTest
    @ValueSource(strings = {"https://evil.example", "null", "http://localhost.evil.example", "https://localhost",
            "http://127.0.0.2", "nicht eine url", "file://"})
    void fremdeOriginsBekommen403(String origin) throws Exception {
        var response = new MockHttpServletResponse();

        var chain = run(origin, response);

        assertThat(chain.getRequest()).isNull();
        assertThat(response.getStatus()).isEqualTo(403);
    }
}
