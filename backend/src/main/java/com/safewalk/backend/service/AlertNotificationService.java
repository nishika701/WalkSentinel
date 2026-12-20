package com.safewalk.backend.service;

import com.safewalk.backend.config.AwsProperties;
import com.safewalk.backend.model.TrustedContact;
import com.safewalk.backend.model.WalkSession;
import com.safewalk.backend.repository.TrustedContactRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.ses.SesClient;
import software.amazon.awssdk.services.ses.model.*;

import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;

@Service
public class AlertNotificationService {

    private static final Logger log = LoggerFactory.getLogger(AlertNotificationService.class);
    private static final DateTimeFormatter IST_FORMAT =
            DateTimeFormatter.ofPattern("dd MMM yyyy, hh:mm:ss a z").withZone(ZoneId.of("Asia/Kolkata"));

    private final SesClient sesClient;
    private final TrustedContactRepository trustedContactRepository;
    private final AwsProperties awsProperties;
    private final VoiceCallService voiceCallService;

    public AlertNotificationService(
            SesClient sesClient,
            TrustedContactRepository trustedContactRepository,
            AwsProperties awsProperties,
            VoiceCallService voiceCallService) {
        this.sesClient = sesClient;
        this.trustedContactRepository = trustedContactRepository;
        this.awsProperties = awsProperties;
        this.voiceCallService = voiceCallService;
    }

    public void sendEscalationAlert(WalkSession session, String triggerReason) {
        List<TrustedContact> contacts = trustedContactRepository.findByUserIdOrderByNameAsc(session.getUser().getId());
        if (contacts.isEmpty()) {
            log.warn("No trusted contacts found for user {} during escalation of session {}",
                    session.getUser().getId(), session.getId());
            return;
        }

        List<String> recipients = contacts.stream()
                .map(TrustedContact::getEmail)
                .toList();

        String gpsLine = (session.getLastLatitude() != null && session.getLastLongitude() != null)
                ? "Last Known GPS: https://maps.google.com/?q=%.6f,%.6f".formatted(
                        session.getLastLatitude(), session.getLastLongitude())
                : "Last Known GPS: Not shared";

        String subject = "[URGENT] WalkSentinel Alert: " + session.getUser().getName() + " (" + triggerReason + ")";
        String body = """
                WalkSentinel Check-In Alert
                --------------------------------
                Commuter: %s (%s)
                Trigger: %s
                Route: %s
                Condition: %s
                Started At: %s
                Expected Check-In: %s
                %s
                Live Guardian Link Token: %s

                Please check on them immediately or view the Guardian Live Timeline.
                India Emergency Helplines: 112 (Emergency) | 1091 (Women Helpline) | 100 (Police)
                """.formatted(
                session.getUser().getName(),
                session.getUser().getEmail(),
                triggerReason,
                session.getRouteLabel(),
                session.getWinterTag(),
                IST_FORMAT.format(session.getStartedAt()),
                IST_FORMAT.format(session.getExpiresAt()),
                gpsLine,
                session.getShareToken()
        );

        try {
            SendEmailRequest emailRequest = SendEmailRequest.builder()
                    .source(awsProperties.getSesFromEmail())
                    .destination(Destination.builder().toAddresses(recipients).build())
                    .message(Message.builder()
                            .subject(Content.builder().data(subject).charset("UTF-8").build())
                            .body(Body.builder()
                                    .text(Content.builder().data(body).charset("UTF-8").build())
                                    .build())
                            .build())
                    .build();

            SendEmailResponse response = sesClient.sendEmail(emailRequest);
            log.info("Sent SES escalation email (messageId={}) to {} for session {}",
                    response.messageId(), recipients, session.getId());
        } catch (Exception ex) {
            log.warn("SES alert dispatch failed for session {} (recipients={}): {}",
                    session.getId(), recipients, ex.getMessage());
        }

        for (TrustedContact contact : contacts) {
            voiceCallService.placeEmergencyCall(session, contact, triggerReason);
            voiceCallService.sendSmsAlert(session, contact, triggerReason);
        }
    }
}
