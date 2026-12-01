# Security and privacy review (30 Nov 2026)

Scope: `main` at 68d0c9d plus the open PRs #111, #121, #123, #125 (bring your own AI key) and
#127 (tips page). Johan runs the app **locally on his Mac** for now and wants to keep the option
of a hosted platform and iOS/Android apps later. So each finding says whether it matters
**now (local)**, **before hosting**, or **before mobile apps**.

Method: read the API, web, infra and LLM code; ran `pnpm audit`; ran the full Chromium e2e suite
(235 tests) against a production build served with the new Content-Security-Policy and a
report endpoint (0 violations; a planted inline script was reported, so the check works);
started the generated nginx config with a real nginx and checked the headers on every path.

## 1. What is already strong

These were checked and need no change.

- **Login.** Magic link plus optional passkeys (ADR-0083). No passwords. Links expire after 15
  minutes, are stored hashed, and are used only by a POST from a button, so mail scanners cannot
  burn them. Cookies are `__Secure-`, `HttpOnly`, `Secure`, `SameSite=Lax`. Origin and CSRF
  checks are on. Sessions are checked against the database on every request, so logout is
  immediate. Login is rate limited per client address. No IP address or user agent is stored.
- **Access control.** Every routine, child, photo and PDF query is scoped to the logged-in
  account and child. Identity comes from the session only, never from the request body.
- **Input checks.** Request bodies are checked field by field. Photo uploads are checked as real
  PNG or JPEG structures, size limited, and stripped of Exif and other metadata. Audio uploads
  are size limited (8 MB) and typed. Files are served with `nosniff` and short-lived HMAC
  signed URLs (5 minutes).
- **Logs.** The API logger is off; log lines carry IDs and error names only. The nginx access
  log drops query strings (step labels are in the picker query). Better Auth telemetry is off
  and refused if switched on by environment variable.
- **Children's data.** No diagnosis or health field anywhere. Voice audio is deleted after
  transcription (and the bucket expires leftovers after 1 day). Account deletion purges
  everything, including the LLM cache entries of that account. Export-my-data works.
  Non-EU AI providers are used only after the parent's explicit opt-in, and every routine
  records `provenance.leftEu`.
- **Local setup.** All dev stack ports bind to `127.0.0.1`. Dev credentials are random per
  machine and written to `infra/compose/.env` with mode 600; `.env` files are git-ignored.
  The Vite dev server listens on localhost only.
- **Bring your own AI key (#125).** Keys are encrypted with AES-256-GCM, bound to the account
  and provider, never logged, never sent back to the browser (only the last 4 characters), and
  deleted with the account. Only stored while the non-EU opt-in is on.
- **Dependencies.** `pnpm audit --prod`: no known vulnerabilities.

## 2. Findings

| ID | Finding | When it matters | Status |
|---|---|---|---|
| H-1 | The API sent no security headers (`nosniff`, frame blocking, referrer policy). Only the photo and PDF routes set `nosniff`. | Now | **Fixed in this PR**: every API answer gets them (`apps/api/src/app.ts`). |
| H-2 | The web server sent no Content-Security-Policy and no other browser security headers. A CSP is the main safety net if a bug ever lets text from a routine run as script. | Now (staging stack, phone over tunnel) and hosting | **Fixed in this PR**: CSP that allows only the app's own origin, plus HSTS, COOP, Permissions-Policy (camera and location off, microphone for this site only), frame blocking and no referrer (`infra/docker/web-entrypoint.sh`). |
| H-3 | One moderate advisory in a dev-only tool: `minimatch` (via ESLint) can be slowed down by a crafted glob pattern. Not shipped in the app. | Low | Open. Goes away when ESLint moves to minimatch 11; no override, because a forced major version could break linting. |
| H-4 | The AI key encryption key (#125) is derived from `PICTO_AUTH_SECRET`. Locally that secret sits in the same `.env` folder as the database password, so encryption protects against a leaked database dump only, not against someone with the Mac. Changing the login secret also makes every stored AI key unreadable (parents would need to paste it again). | Before hosting | **Done in #125**: a separate `PICTO_AI_KEY_SECRET` (required outside development and test) and a key version per row, so a rotation can re-encrypt. |
| H-5 | Children's routines, photos and PDFs are stored unencrypted in the Docker volumes on the Mac. | Now | Johan: keep **FileVault** on (macOS disk encryption). `pnpm dev:down` keeps the data; to wipe it all, `docker compose -f infra/compose/dev.yml down -v`. |
| H-6 | The staging stack's Cloudflare tunnel makes the app reachable on a public URL. The app shell has a basic-auth gate, the API relies on login (links only appear in the server terminal). While the tunnel is on, traffic passes through Cloudflare, a non-EU company. | Now, if the tunnel is used | Use the tunnel only for short phone tests with Johan's own data; keep it off otherwise. |
| H-7 | No per-address rate limits in front of the API, and the per-account AI quota (200 calls a day) is kept in memory, so it resets on restart (S11-1). Sign-up is open (A6), so on a public site anyone could create accounts and use GPU time. | Before hosting | **#135**: quotas in PostgreSQL per account and in total (`PICTO_LLM_TOTAL_MAX`), per-address limits in nginx. Still open: an invite list instead of open sign-up. |
| H-8 | No real email provider (A4), so login is switched off outside the `development` and `test` profiles (S19-9). No per-address limit on login links yet (S19-3). | Before hosting | **#134**: any SMTP provider by settings, login on when it is set, 3 links per address per 15 minutes. Still open: Johan picks the provider (A4). |
| H-9 | No privacy notice page in the app, and the 12-month inactivity purge (PRV-05) is not built yet (the last-login date is recorded for it). | Before hosting | **#138** (privacy notice, draft text for legal review) and **#139** (warning after 335 days, deletion after 365). |

## 3. Running locally: checklist for Johan

1. Keep FileVault on.
2. Start with `pnpm dev`; do not add `--host` to the web server, and do not change the
   `127.0.0.1` port bindings.
3. If you use Ollama installed on the Mac (not the container), leave `OLLAMA_HOST` unset so it
   listens on the Mac only.
4. Use the Cloudflare tunnel (staging stack) only while testing on the phone, then stop it.
5. Your own AI keys: paste them in the app only; never in chat, issues or commit messages.
6. Do not commit `infra/compose/.env` or `infra/docker/.env.staging` (both are git-ignored).

## 4. Path to a hosted platform

Items 1 to 3 and the notice and purge from item 6 are built (30 Nov 2026, #134, #135, #125, #138, #139); what is left is picking the providers and the legal work. The order:

1. **Email and login (H-8):** pick an EU email provider (A4), add the per-address link limit
   (S19-3), add a production profile with login on, and make the API refuse to start without
   `PICTO_ENV`.
2. **Cost and abuse (H-7):** a PostgreSQL quota store (S11-1), a global daily AI budget, per
   address rate limits in nginx (`limit_req` on `/v1`, tighter on POST), and an invite list or
   waitlist for the first parents instead of open sign-up.
3. **Secrets (H-4):** a separate AI key secret in a secret manager, with rotation.
4. **Domain and TLS:** fix the public domain first (passkeys are bound to it, S19-10), then
   HSTS with `includeSubDomains`.
5. **EU hosting and processors:** EU host for app, database, storage and GPU; every processor
   (host, email, CDN or tunnel) in the processor register with a DPA; encrypted backups in a
   second EU location (OPS-02); monitoring with personal data scrubbed (OPS-01).
6. **Legal and copy:** privacy notice page (H-9), the light privacy assessment (PRV-03), the
   legal review for bring-your-own keys (Q5), the inactivity purge (PRV-05), and the Sclera
   rights check (C4) before any public release.

## 5. Path to iOS and Android apps

The code already keeps this open: the API is a separate service, all settings come from the
environment, login sits behind `AuthService` (only `better-auth.ts` imports the library), and AI
keys sit behind `AiKeyStore`. Steps, after hosting:

1. **PWA first.** The app is already an installable PWA. Once hosted, parents can add it to the
   home screen on Android and iOS with no app store. This is the cheapest test of demand.
2. **Store apps** (for example a Capacitor wrapper around the same React app) would need:
   - the API on its own origin with a CORS allow-list, and a token login for the app (cookies
     across origins in app web views are unreliable);
   - universal links (iOS) and app links (Android) so the magic link opens the app, plus the
     associated-domain files so passkeys work;
   - the CSP extended for the app's origin, microphone permission texts, and the store privacy
     forms (data collected, children's data; the app is for parents, not a Kids category app).

## 6. Takeaways

- The app was already built with care: login, access checks, uploads, logs and children's data
  handling are solid.
- This PR adds the missing browser security headers on the API and the web server.
- For local use the main remaining step is on the Mac itself: FileVault on, tunnel off when not
  testing.
- Hosting needs email, abuse limits, secret handling and the legal items in section 4 first.
- Store apps are a later step; the PWA covers phones as soon as the app is hosted.
