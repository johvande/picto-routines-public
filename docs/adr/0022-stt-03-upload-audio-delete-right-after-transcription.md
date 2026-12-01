# ADR-0022: Upload audio, delete right after transcription

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: STT-03
- Related register items: PRV-05
- MVP-blocking: Yes

## Context

Question: Audio capture and retention.

Options considered: (a) Stream to server, delete after transcription; (b) Upload file, delete after transcription; (c) On-device transcription.

Trade-offs: (a) lower latency, more complex; (b) simple; (c) best privacy, device load and model size issues.

## Decision

Recommendation accepted as written: (b) with deletion right after transcript is saved and parent sees the transcript to correct it.

## Consequences

- Audio is uploaded as a file, transcribed, then deleted; deletion is tested.
- The parent sees and can correct the transcript before parsing.
- No audio is ever written to logs, backups or analytics.
