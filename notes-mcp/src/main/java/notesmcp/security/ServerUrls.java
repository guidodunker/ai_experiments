package notesmcp.security;

import org.springframework.boot.web.server.context.WebServerInitializedEvent;
import org.springframework.context.ApplicationListener;

/**
 * Issuer und MCP-Ressource. Ohne konfigurierten Issuer gilt {@code http://127.0.0.1:<port>}; der Port steht erst nach
 * dem Start des Webservers fest.
 */
public class ServerUrls implements ApplicationListener<WebServerInitializedEvent> {

    private final String configuredIssuer;
    private volatile String issuer;

    public ServerUrls(String configuredIssuer) {
        this.configuredIssuer = configuredIssuer;
        this.issuer = configuredIssuer;
    }

    @Override
    public void onApplicationEvent(WebServerInitializedEvent event) {
        portKnown(event.getWebServer().getPort());
    }

    void portKnown(int port) {
        if (configuredIssuer == null) {
            issuer = "http://127.0.0.1:" + port;
        }
    }

    public String issuer() {
        String current = issuer;
        if (current == null) {
            throw new IllegalStateException("Issuer unbekannt, der Webserver ist noch nicht gestartet");
        }
        return current;
    }

    public String mcpResource() {
        return issuer() + "/mcp";
    }
}
