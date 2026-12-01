# ADR-0009: Public symbol bucket, private user bucket, EU-only

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: BE-05
- Related register items: PIC-02, PRV-05
- MVP-blocking: Yes

## Context

Question: Object storage for picto assets, photos and PDFs.

Options considered: (a) S3-compatible store at the same EU provider; (b) Database blobs; (c) CDN-fronted public bucket for licensed pictos plus private bucket for user data.

Trade-offs: (a) standard; (b) simple but bloats DB; (c) fast asset delivery, must keep user photos strictly private.

## Decision

Recommendation accepted as written: (c) with EU-only CDN or no CDN in MVP.

## Consequences

- Licensed symbol assets go in a bucket that may be public or fronted by an EU-only CDN (or no CDN in MVP).
- User photos and PDFs go in a private bucket, served only through short-lived signed URLs.
- Bucket separation is enforced in code and in infrastructure policy.
