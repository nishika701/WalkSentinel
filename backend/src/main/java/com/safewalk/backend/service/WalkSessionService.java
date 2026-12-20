package com.safewalk.backend.service;

import com.safewalk.backend.dto.ApiDtos.*;
import com.safewalk.backend.model.*;
import com.safewalk.backend.repository.SessionEventRepository;
import com.safewalk.backend.repository.UserRepository;
import com.safewalk.backend.repository.WalkSessionRepository;
import jakarta.persistence.EntityNotFoundException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

@Service
public class WalkSessionService {

    private static final Logger log = LoggerFactory.getLogger(WalkSessionService.class);
    private static final SecureRandom RANDOM = new SecureRandom();

    private final WalkSessionRepository walkSessionRepository;
    private final SessionEventRepository sessionEventRepository;
    private final UserRepository userRepository;
    private final WalkTimerSchedulerService schedulerService;
    private final AlertNotificationService alertNotificationService;
    private final S3PresignService s3PresignService;
    private final com.safewalk.backend.config.AwsProperties awsProperties;

    public WalkSessionService(
            WalkSessionRepository walkSessionRepository,
            SessionEventRepository sessionEventRepository,
            UserRepository userRepository,
            WalkTimerSchedulerService schedulerService,
            AlertNotificationService alertNotificationService,
            S3PresignService s3PresignService,
            com.safewalk.backend.config.AwsProperties awsProperties) {
        this.walkSessionRepository = walkSessionRepository;
        this.sessionEventRepository = sessionEventRepository;
        this.userRepository = userRepository;
        this.schedulerService = schedulerService;
        this.alertNotificationService = alertNotificationService;
        this.s3PresignService = s3PresignService;
        this.awsProperties = awsProperties;
    }

    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void recoverActiveTimersOnStartup() {
        if (awsProperties.isSchedulerEnabled()) {
            return; // EventBridge Scheduler persists timers in AWS across server restarts
        }
        List<WalkSession> activeSessions = walkSessionRepository.findByStatus(WalkStatus.ACTIVE);
        if (activeSessions.isEmpty()) {
            return;
        }
        log.info("Recovering {} ACTIVE walk timer(s) after server restart...", activeSessions.size());
        Instant now = Instant.now();
        for (WalkSession session : activeSessions) {
            if (session.getExpiresAt().isAfter(now)) {
                String scheduleName = schedulerService.scheduleEscalation(session.getId(), session.getExpiresAt());
                session.setScheduleName(scheduleName);
                walkSessionRepository.save(session);
            } else {
                log.info("Active session {} expired while server was down; escalating now.", session.getId());
                autoEscalate(session.getId(), "startup-recovery-" + session.getId());
            }
        }
    }

    @Transactional
    public WalkSessionResponse startWalk(StartWalkRequest request, String idempotencyKey) {
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            var existing = sessionEventRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                return toResponse(existing.get().getSession());
            }
        }

        User commuter = userRepository.findAll().stream()
                .findFirst()
                .orElseThrow(() -> new IllegalStateException("No demo commuter seeded in database."));

        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(request.durationSeconds());

        WalkSession session = new WalkSession();
        session.setUser(commuter);
        session.setRouteLabel(request.routeLabel().trim());
        session.setWinterTag(request.winterTag().trim());
        session.setStatus(WalkStatus.ACTIVE);
        session.setShareToken(generateShareToken());
        session.setDurationSeconds(request.durationSeconds());
        session.setStartedAt(now);
        session.setExpiresAt(expiresAt);
        if (request.latitude() != null && request.longitude() != null) {
            session.setLastLatitude(request.latitude());
            session.setLastLongitude(request.longitude());
        }

        session = walkSessionRepository.save(session);

        String scheduleName = schedulerService.scheduleEscalation(session.getId(), expiresAt);
        session.setScheduleName(scheduleName);
        session = walkSessionRepository.save(session);

        String startNote = "Walk started (" + request.winterTag().trim() + ")";
        if (request.note() != null && !request.note().isBlank()) {
            startNote += " · " + request.note().trim();
        }

        appendEvent(
                session,
                EventType.STARTED,
                startNote,
                null,
                idempotencyKey,
                request.latitude(),
                request.longitude()
        );

        return toResponse(session);
    }

    @Transactional(readOnly = true)
    public List<WalkSessionResponse> listSessions() {
        User commuter = userRepository.findAll().stream().findFirst().orElse(null);
        if (commuter == null) {
            return List.of();
        }
        return walkSessionRepository.findByUserIdOrderByStartedAtDesc(commuter.getId())
                .stream()
                .map(this::toResponse)
                .toList();
    }

    @Transactional(readOnly = true)
    public WalkSessionResponse getSession(UUID sessionId) {
        WalkSession session = findSessionOrThrow(sessionId);
        return toResponse(session);
    }

    @Transactional(readOnly = true)
    public WalkSessionResponse trackByShareToken(String shareToken) {
        WalkSession session = walkSessionRepository.findByShareToken(shareToken)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Walk session not found"));
        return toResponse(session);
    }

    @Transactional
    public WalkSessionResponse addCheckpoint(UUID sessionId, CheckpointRequest request, String idempotencyKey) {
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            var existing = sessionEventRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                log.info("Idempotent replay ignored for checkpoint key '{}'", idempotencyKey);
                return toResponse(existing.get().getSession());
            }
        }

        WalkSession session = findSessionOrThrow(sessionId);
        if (session.getStatus() != WalkStatus.ACTIVE) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Cannot add checkpoint to session in terminal state: " + session.getStatus());
        }

        boolean hasPhoto = request.s3ObjectKey() != null && !request.s3ObjectKey().isBlank();
        EventType eventType = hasPhoto ? EventType.PHOTO_UPLOADED : EventType.CHECKPOINT;
        String note = (request.note() != null && !request.note().isBlank())
                ? request.note().trim()
                : (hasPhoto ? "Uploaded winter checkpoint photo" : "Commuter checked in");

        if (request.latitude() != null && request.longitude() != null) {
            session.setLastLatitude(request.latitude());
            session.setLastLongitude(request.longitude());
            session = walkSessionRepository.save(session);
        }

        appendEvent(
                session,
                eventType,
                note,
                hasPhoto ? request.s3ObjectKey().trim() : null,
                idempotencyKey,
                request.latitude(),
                request.longitude()
        );
        return toResponse(session);
    }

    @Transactional
    public WalkSessionResponse extendWalk(UUID sessionId, int extraSeconds, String idempotencyKey) {
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            var existing = sessionEventRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                return toResponse(existing.get().getSession());
            }
        }

        WalkSession session = findSessionOrThrow(sessionId);
        if (session.getStatus() != WalkStatus.ACTIVE) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Cannot extend timer; session is already in terminal state: " + session.getStatus());
        }

        Instant baseTime = session.getExpiresAt().isAfter(Instant.now()) ? session.getExpiresAt() : Instant.now();
        Instant newExpiresAt = baseTime.plusSeconds(extraSeconds);
        session.setExpiresAt(newExpiresAt);
        session.setDurationSeconds(session.getDurationSeconds() + extraSeconds);

        String newScheduleName = schedulerService.rescheduleEscalation(
                session.getScheduleName(),
                session.getId(),
                newExpiresAt
        );
        session.setScheduleName(newScheduleName);
        session = walkSessionRepository.saveAndFlush(session);

        int mins = Math.max(1, extraSeconds / 60);
        appendEvent(
                session,
                EventType.EXTENDED,
                "Extended check-in timer by +" + mins + " min.",
                null,
                idempotencyKey
        );

        return toResponse(session);
    }

    @Transactional
    public WalkSessionResponse markSafe(UUID sessionId, String idempotencyKey) {
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            var existing = sessionEventRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                return toResponse(existing.get().getSession());
            }
        }

        WalkSession session = findSessionOrThrow(sessionId);
        if (session.getStatus() == WalkStatus.SAFE) {
            return toResponse(session);
        }
        if (session.getStatus() != WalkStatus.ACTIVE) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Cannot mark SAFE; session is already in terminal state: " + session.getStatus());
        }

        session.setStatus(WalkStatus.SAFE);
        session.setCompletedAt(Instant.now());
        session = walkSessionRepository.saveAndFlush(session);

        schedulerService.cancelEscalation(session.getScheduleName());
        appendEvent(session, EventType.MARKED_SAFE, "Commuter arrived safely and ended the walk.", null, idempotencyKey);

        return toResponse(session);
    }

    @Transactional
    public WalkSessionResponse triggerSos(UUID sessionId, String idempotencyKey) {
        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            var existing = sessionEventRepository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                return toResponse(existing.get().getSession());
            }
        }

        WalkSession session = findSessionOrThrow(sessionId);
        if (session.getStatus() == WalkStatus.ESCALATED) {
            return toResponse(session);
        }
        if (session.getStatus() != WalkStatus.ACTIVE) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Cannot trigger SOS; session is already in terminal state: " + session.getStatus());
        }

        session.setStatus(WalkStatus.ESCALATED);
        session.setCompletedAt(Instant.now());
        session = walkSessionRepository.saveAndFlush(session);

        schedulerService.cancelEscalation(session.getScheduleName());
        appendEvent(session, EventType.SOS_TRIGGERED, "Commuter triggered manual SOS alert!", null, idempotencyKey);
        alertNotificationService.sendEscalationAlert(session, "MANUAL SOS");

        return toResponse(session);
    }

    @Transactional
    public void autoEscalate(UUID sessionId, String sqsDedupeKey) {
        String idempotencyKey = "sqs-timeout-" + sessionId;
        if (sessionEventRepository.existsByIdempotencyKey(idempotencyKey)) {
            log.info("Duplicate SQS timeout delivery ignored for session {}", sessionId);
            return;
        }

        WalkSession session = walkSessionRepository.findById(sessionId).orElse(null);
        if (session == null) {
            log.warn("Auto-escalation skipped: session {} not found", sessionId);
            return;
        }

        if (session.getStatus() != WalkStatus.ACTIVE) {
            log.info("Auto-escalation skipped: session {} is already in state {}", sessionId, session.getStatus());
            return;
        }

        session.setStatus(WalkStatus.ESCALATED);
        session.setCompletedAt(Instant.now());
        session = walkSessionRepository.saveAndFlush(session);

        try {
            appendEvent(session, EventType.AUTO_ESCALATED,
                    "Dead-man's switch timer expired without check-in. Contacts alerted.",
                    null,
                    idempotencyKey);
            alertNotificationService.sendEscalationAlert(session, "TIMER EXPIRED (AUTO-ESCALATION)");
        } catch (DataIntegrityViolationException ex) {
            log.info("Concurrent auto-escalation deduplicated by idempotency_key for session {}", sessionId);
        }
    }

    private WalkSession findSessionOrThrow(UUID sessionId) {
        return walkSessionRepository.findById(sessionId)
                .orElseThrow(() -> new EntityNotFoundException("WalkSession not found: " + sessionId));
    }

    private void appendEvent(WalkSession session, EventType type, String note, String s3ObjectKey, String idempotencyKey) {
        appendEvent(session, type, note, s3ObjectKey, idempotencyKey, null, null);
    }

    private void appendEvent(
            WalkSession session,
            EventType type,
            String note,
            String s3ObjectKey,
            String idempotencyKey,
            Double latitude,
            Double longitude) {
        String normalizedKey = (idempotencyKey != null && !idempotencyKey.isBlank()) ? idempotencyKey.trim() : null;
        SessionEvent event = new SessionEvent(session, type, note, s3ObjectKey, normalizedKey, latitude, longitude);
        sessionEventRepository.saveAndFlush(event);
    }

    private WalkSessionResponse toResponse(WalkSession session) {
        List<SessionEventResponse> events = sessionEventRepository.findBySessionIdOrderByCreatedAtAsc(session.getId())
                .stream()
                .map(e -> new SessionEventResponse(
                        e.getId(),
                        e.getEventType().name(),
                        e.getNote(),
                        e.getS3ObjectKey(),
                        e.getS3ObjectKey() != null ? s3PresignService.createDownloadUrl(e.getS3ObjectKey()) : null,
                        e.getIdempotencyKey(),
                        e.getLatitude(),
                        e.getLongitude(),
                        e.getCreatedAt()
                ))
                .toList();

        return new WalkSessionResponse(
                session.getId(),
                session.getUser().getName(),
                session.getRouteLabel(),
                session.getWinterTag(),
                session.getStatus().name(),
                session.getShareToken(),
                session.getDurationSeconds(),
                session.getStartedAt(),
                session.getExpiresAt(),
                session.getCompletedAt(),
                session.getScheduleName(),
                session.getLastLatitude(),
                session.getLastLongitude(),
                session.getVersion(),
                events
        );
    }

    private String generateShareToken() {
        byte[] bytes = new byte[12];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
