package com.safewalk.backend.service;

import com.safewalk.backend.config.TwilioProperties;
import com.safewalk.backend.model.TrustedContact;
import com.safewalk.backend.model.WalkSession;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;

@Service
public class VoiceCallService {

    private static final Logger log = LoggerFactory.getLogger(VoiceCallService.class);

    private final TwilioProperties twilioProperties;
    private final HttpClient httpClient;

    public VoiceCallService(TwilioProperties twilioProperties) {
        this.twilioProperties = twilioProperties;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
    }

    public void placeEmergencyCall(WalkSession session, TrustedContact contact, String triggerReason) {
        if (contact.getPhone() == null || contact.getPhone().isBlank()) {
            return;
        }

        String normalizedTo = normalizePhoneNumber(contact.getPhone());
        String spokenMessage = String.format(
                "Urgent WalkSentinel alert. %s did not check in on route %s. Condition: %s. Reason: %s. Please check your email or Guardian Live View immediately.",
                escapeXml(session.getUser().getName()),
                escapeXml(session.getRouteLabel()),
                escapeXml(session.getWinterTag()),
                escapeXml(triggerReason)
        );
        String twiml = "<Response><Say voice=\"alice\">" + spokenMessage + "</Say></Response>";

        if (!twilioProperties.isConfigured()) {
            log.info("[SIMULATED VOICE CALL] To={} ({}) | Session={} | Message=\"{}\"",
                    normalizedTo, contact.getName(), session.getId(), spokenMessage);
            return;
        }

        try {
            String form = "To=" + urlEncode(normalizedTo)
                    + "&From=" + urlEncode(twilioProperties.getFromNumber().trim())
                    + "&Twiml=" + urlEncode(twiml);

            String basicAuth = Base64.getEncoder().encodeToString(
                    (twilioProperties.getAccountSid().trim() + ":" + twilioProperties.getAuthToken().trim())
                            .getBytes(StandardCharsets.UTF_8)
            );

            URI uri = URI.create("https://api.twilio.com/2010-04-01/Accounts/"
                    + twilioProperties.getAccountSid().trim() + "/Calls.json");

            HttpResponse<String> response = sendCallRequest(uri, basicAuth, form);
            if (response.statusCode() == 400 && response.body() != null
                    && response.body().contains("trial accounts have limited parameter access")) {
                String fallbackUrl = (twilioProperties.getTwimlUrl() != null && !twilioProperties.getTwimlUrl().isBlank())
                        ? twilioProperties.getTwimlUrl().trim()
                        : "http://demo.twilio.com/docs/voice.xml";
                log.info("Twilio trial account restricts inline Twiml; retrying with Url={}", fallbackUrl);
                String urlForm = "To=" + urlEncode(normalizedTo)
                        + "&From=" + urlEncode(twilioProperties.getFromNumber().trim())
                        + "&Url=" + urlEncode(fallbackUrl);
                response = sendCallRequest(uri, basicAuth, urlForm);
            }

            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                log.info("Twilio emergency voice call initiated to {} ({}) for session {} [HTTP {}]",
                        normalizedTo, contact.getName(), session.getId(), response.statusCode());
            } else {
                log.warn("Twilio voice call returned HTTP {} for {} ({}): {}",
                        response.statusCode(), normalizedTo, contact.getName(), response.body());
            }
        } catch (Exception ex) {
            log.warn("Twilio voice call failed for {} ({}): {}",
                    normalizedTo, contact.getName(), ex.getMessage());
        }
    }

    public void sendSmsAlert(WalkSession session, TrustedContact contact, String triggerReason) {
        if (contact.getPhone() == null || contact.getPhone().isBlank()) {
            return;
        }

        String normalizedTo = normalizePhoneNumber(contact.getPhone());
        String gpsPart = (session.getLastLatitude() != null && session.getLastLongitude() != null)
                ? " GPS: https://maps.google.com/?q=%.5f,%.5f".formatted(
                        session.getLastLatitude(), session.getLastLongitude())
                : "";
        String smsBody = String.format(
                "[WalkSentinel URGENT] %s did not check in on \"%s\" (%s). Reason: %s.%s",
                session.getUser().getName(),
                session.getRouteLabel(),
                session.getWinterTag(),
                triggerReason,
                gpsPart
        );

        if (!twilioProperties.isConfigured()) {
            log.info("[SIMULATED SMS ALERT] To={} ({}) | Body=\"{}\"",
                    normalizedTo, contact.getName(), smsBody);
            return;
        }

        try {
            String form = "To=" + urlEncode(normalizedTo)
                    + "&From=" + urlEncode(twilioProperties.getFromNumber().trim())
                    + "&Body=" + urlEncode(smsBody);

            String basicAuth = Base64.getEncoder().encodeToString(
                    (twilioProperties.getAccountSid().trim() + ":" + twilioProperties.getAuthToken().trim())
                            .getBytes(StandardCharsets.UTF_8)
            );

            URI uri = URI.create("https://api.twilio.com/2010-04-01/Accounts/"
                    + twilioProperties.getAccountSid().trim() + "/Messages.json");

            HttpResponse<String> response = sendCallRequest(uri, basicAuth, form);
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                log.info("Twilio SMS alert sent to {} ({}) for session {} [HTTP {}]",
                        normalizedTo, contact.getName(), session.getId(), response.statusCode());
            } else {
                log.warn("Twilio SMS returned HTTP {} for {} ({}): {}",
                        response.statusCode(), normalizedTo, contact.getName(), response.body());
            }
        } catch (Exception ex) {
            log.warn("Twilio SMS failed for {} ({}): {}",
                    normalizedTo, contact.getName(), ex.getMessage());
        }
    }

    private HttpResponse<String> sendCallRequest(URI uri, String basicAuth, String form) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(uri)
                .timeout(Duration.ofSeconds(10))
                .header("Authorization", "Basic " + basicAuth)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString(form))
                .build();
        return httpClient.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private String normalizePhoneNumber(String rawPhone) {
        String cleaned = rawPhone.replaceAll("[\\s()-]", "");
        if (!cleaned.startsWith("+") && cleaned.length() == 10) {
            return "+91" + cleaned;
        }
        return cleaned;
    }

    private String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private String escapeXml(String value) {
        if (value == null) return "";
        return value.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }
}
