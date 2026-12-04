package notesmcp.security;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.oauth2.server.authorization.OAuth2AuthorizationServerConfigurer;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.server.authorization.InMemoryOAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationProvider;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2ClientRegistrationAuthenticationValidator;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;
import org.springframework.security.oauth2.server.authorization.converter.OAuth2ClientRegistrationRegisteredClientConverter;
import org.springframework.security.oauth2.server.authorization.settings.AuthorizationServerSettings;
import org.springframework.security.oauth2.server.authorization.settings.ClientSettings;
import org.springframework.security.oauth2.server.authorization.token.JwtEncodingContext;
import org.springframework.security.oauth2.server.authorization.token.OAuth2TokenCustomizer;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint;
import org.springframework.security.web.util.matcher.MediaTypeRequestMatcher;

@Configuration(proxyBeanMethods = false)
public class AuthorizationServerConfig {

    /** Öffentliche Clients bekommen von Spring Security kein Refresh-Token, daher eine lange Laufzeit. */
    static final Duration ACCESS_TOKEN_TTL = Duration.ofHours(8);

    /**
     * Metadaten, die Funktionen ankündigen, die öffentliche Clients hier nicht nutzen können (Revocation und
     * Introspection nur mit Client-Secret) oder die der Resource Server nicht prüft (DPoP).
     */
    private static final Set<String> UNADVERTISED_METADATA = Set.of(
            "revocation_endpoint", "revocation_endpoint_auth_methods_supported",
            "introspection_endpoint", "introspection_endpoint_auth_methods_supported",
            "dpop_signing_alg_values_supported");

    @Bean
    ServerUrls serverUrls(AuthProperties properties) {
        return new ServerUrls(properties.issuer());
    }

    @Bean
    @Order(1)
    SecurityFilterChain authorizationServerChain(HttpSecurity http, RegisteredClientRepository clients,
            OAuth2AuthorizationService authorizations) throws Exception {
        var authorizationServer = new OAuth2AuthorizationServerConfigurer();
        http.securityMatcher(authorizationServer.getEndpointsMatcher())
                .with(authorizationServer, as -> as
                        .registeredClientRepository(clients)
                        .authorizationService(authorizations)
                        .authorizationServerMetadataEndpoint(metadata -> metadata.authorizationServerMetadataCustomizer(
                                builder -> builder
                                        .tokenEndpointAuthenticationMethods(methods -> {
                                            methods.clear();
                                            methods.add(ClientAuthenticationMethod.NONE.getValue());
                                        })
                                        .grantTypes(grantTypes -> {
                                            grantTypes.clear();
                                            grantTypes.add(AuthorizationGrantType.AUTHORIZATION_CODE.getValue());
                                        })
                                        .claims(claims -> claims.keySet().removeAll(UNADVERTISED_METADATA))))
                        .clientRegistrationEndpoint(registration -> registration
                                .openRegistrationAllowed(true)
                                .authenticationProviders(providers -> providers.forEach(provider -> {
                                    if (provider instanceof OAuth2ClientRegistrationAuthenticationProvider p) {
                                        configure(p);
                                    }
                                }))))
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers("/oauth2/register").permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(exceptions -> exceptions.defaultAuthenticationEntryPointFor(
                        new LoginUrlAuthenticationEntryPoint("/login"),
                        new MediaTypeRequestMatcher(MediaType.TEXT_HTML)));
        return http.build();
    }

    private static void configure(OAuth2ClientRegistrationAuthenticationProvider provider) {
        provider.setAuthenticationValidator(new LoopbackClientRegistrationValidator()
                .andThen(OAuth2ClientRegistrationAuthenticationValidator.DEFAULT_SCOPE_VALIDATOR));
        var converter = new OAuth2ClientRegistrationRegisteredClientConverter();
        converter.setTokenSettingsCustomizer(tokens -> tokens.accessTokenTimeToLive(ACCESS_TOKEN_TTL));
        provider.setRegisteredClientConverter(registration -> {
            RegisteredClient client = converter.convert(registration);
            return RegisteredClient.from(client)
                    .clientSettings(ClientSettings.withSettings(client.getClientSettings().getSettings())
                            .requireProofKey(true)
                            .requireAuthorizationConsent(false)
                            .build())
                    .build();
        });
    }

    @Bean
    RegisteredClientRepository registeredClientRepository() {
        return new InMemoryClientRepository();
    }

    @Bean
    OAuth2AuthorizationService authorizationService() {
        return new InMemoryOAuth2AuthorizationService();
    }

    @Bean
    AuthorizationServerSettings authorizationServerSettings(AuthProperties properties) {
        // Ohne konfigurierten Issuer leitet der Authorization Server ihn aus der Anfrage-URL ab.
        var settings = AuthorizationServerSettings.builder();
        if (properties.issuer() != null) {
            settings.issuer(properties.issuer());
        }
        return settings.build();
    }

    @Bean
    OAuth2TokenCustomizer<JwtEncodingContext> audienceTokenCustomizer(ServerUrls urls) {
        return new AudienceTokenCustomizer(urls::mcpResource);
    }

    @Bean
    JWKSource<SecurityContext> jwkSource() {
        KeyPair keyPair = generateRsaKey();
        RSAKey rsaKey = new RSAKey.Builder((RSAPublicKey) keyPair.getPublic())
                .privateKey((RSAPrivateKey) keyPair.getPrivate())
                .keyID(UUID.randomUUID().toString())
                .build();
        return new ImmutableJWKSet<>(new JWKSet(rsaKey));
    }

    private static KeyPair generateRsaKey() {
        try {
            var generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(2048);
            return generator.generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
