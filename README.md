# WalkSentinel (Winter Hacks 2026)

A **cloud dead-man's-switch** web app built for late-night Indian winter commutes. In December–January, early sunsets (5:30 PM), dense winter fog, and cold-induced phone battery drain make the final 10–30 minute "last mile" walk from a metro station, bus stop, or main road to home/hostel high-risk.

Instead of relying on a phone with dying battery or dropped signal to press SOS, **WalkSentinel arms a server-side countdown timer on AWS the moment a walk begins**. If the commuter does not check in before the timer expires, trusted contacts are automatically alerted via **Amazon SES** (email with IST timestamp + Google Maps GPS pin), **Twilio Voice** (automated emergency phone call), and a zero-install **Guardian Live View** with audio alerts.

## Key Features
- **Cloud Dead-Man's Switch:** Server-side timer (`EventBridge Scheduler` → `SQS`) escalates automatically even if the commuter's phone loses battery or network.
- **+10 min Extend:** Reschedules the cloud timer seamlessly if the commuter is delayed.
- **Real GPS + Google Maps Links:** Captures browser geolocation on walk start, checkpoints, and photo proofs.
- **Offline-Resilient Check-Ins:** `localStorage` queue with `Idempotency-Key` headers replays checkpoints, `+10 min Extend`, Safe check-ins, and SOS when signal returns.
- **Direct-to-S3 Photo Proof:** 5-minute presigned S3 `PUT` URLs upload route/landmark photos directly from the browser.
- **Zero-Install Guardian Live View & Audio Alerts:** Shareable `?track=<token>` page (plus 1-tap WhatsApp share) with 3-second polling, urgent audio alert beeps on `ESCALATED`, and India emergency helplines (`112`, `1091`, `100`).

## AWS Architecture

```mermaid
flowchart LR
    U[Commuter Browser<br/>React + Offline Queue + GPS] -->|Start / Extend / Safe / SOS| API[Spring Boot API]
    U -->|Presigned PUT| S3[(Amazon S3<br/>Checkpoint Photos)]
    API -->|Arm / Reschedule / Cancel| EB[AWS EventBridge Scheduler]
    EB -->|Timeout Trigger| SQS[(Amazon SQS<br/>Escalation Queue)]
    SQS -->|@SqsListener| API
    API -->|Persist + Optimistic Lock| PG[(PostgreSQL)]
    API -->|Email Alert + GPS| SES[Amazon SES]
    API -->|Automated Voice Call| TW[Twilio Voice API]
    G[Guardian Browser<br/>Live View + Audio Beep] -->|Poll /api/public/track| API
```

## Tech Stack
- **Backend:** Java 17+, Spring Boot 3.4, Spring Data JPA, Spring Cloud AWS (SQS), AWS SDK v2 (EventBridge Scheduler, S3 Presigner, SES), PostgreSQL
- **Frontend:** React 19, Vite, Tailwind CSS v4, Web Audio API (`AudioContext`), `navigator.geolocation`, `localStorage` offline queue with `Idempotency-Key`
- **Zero-Cost Local Dev:** Docker Compose with PostgreSQL 16 + LocalStack (SQS, S3, SES)

## Quick Start (Zero-Cost Local Mode)

1. **Start PostgreSQL & LocalStack:**
   ```bash
   docker compose up -d
   ```

2. **Run the Spring Boot Backend:**
   ```bash
   cd backend
   ./mvnw spring-boot:run
   ```
   *(On Windows PowerShell: `.\mvnw.cmd spring-boot:run`)*

3. **Run the React Frontend:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
   Open [http://localhost:5173](http://localhost:5173).

## Switching to Real AWS Free Tier (`ap-south-1`)
Set `SPRING_PROFILES_ACTIVE=aws` and provide:
- `AWS_REGION` (default `ap-south-1`)
- `SAFEWALK_S3_BUCKET`
- `SAFEWALK_SQS_QUEUE_NAME`
- `SAFEWALK_SQS_QUEUE_ARN`
- `SAFEWALK_SCHEDULER_ROLE_ARN`
- `SAFEWALK_SES_FROM_EMAIL`

### Optional: Real Twilio Automated Voice Calls
Set these environment variables on the backend (when omitted, voice calls are cleanly simulated in logs):
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_FROM_NUMBER`
- `TWILIO_TWIML_URL` *(optional TwiML XML URL for trial accounts)*

## AI Tools Used
- **Antigravity (Google DeepMind)** — used for architecture refinement, UI polish and Twilio voice alert integration.
