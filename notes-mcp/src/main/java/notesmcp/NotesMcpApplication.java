package notesmcp;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class NotesMcpApplication {

    public static void main(String[] args) {
        SpringApplication.run(NotesMcpApplication.class, args);
    }
}
