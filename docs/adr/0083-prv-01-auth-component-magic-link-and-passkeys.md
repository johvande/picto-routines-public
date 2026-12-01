# ADR-0083: Authentication component for magic link and passkeys

- Status: Accepted
- Date: 2026-10-31
- Deciders: Johan, 31 Oct 2026 11:01 CET (all proposed defaults accepted; A4 left open)
- Register ID: PRV-01 (component choice that ADR-0051 left to the first auth story)
- Related register items: BE-01, BE-03, BE-04, PRV-03, PRV-04, PRV-05, DM-01, DM-04, OPS-01
- MVP-blocking: Yes (S-19 waits for this ADR)

## Context

ADR-0051 (PRV-01, accepted) already decides how parents log in: an email magic link, with passkeys as an option, no social login and no passwords. It leaves one choice open: which component runs the login, as long as it is self-hosted in the EU or sits with an EU-hosted provider. S-19 asks for that choice in an ADR before any code.

The S-19 acceptance criteria:

- Magic link login. Links expire and work only once.
- Optional passkey registration and login.
- The auth component is recorded in an ADR and runs in the EU.
- Email delivery sits behind an adapter, with a dev mailbox.

Constraints from other accepted decisions:

- **EU hosting (ADR-0005, BE-01):** an EU-owned provider (Hetzner, Scaleway or OVHcloud) in EU-only regions. US hyperscalers are out for the MVP.
- **Modular monolith (ADR-0007, BE-03):** one deployable API with an `accounts` module, behind an exported interface. No other module reads its tables.
- **PostgreSQL (ADR-0008, BE-04):** one PostgreSQL database for the app.
- **Processors (ADR-0054, PRV-04):** every outside processor needs a DPA and a line in the processor register.
- **Retention (ADR-0055, PRV-05):** account deletion purges everything. Accounts inactive for 12 months are purged after a warning email. Export-my-data is in the MVP.
- **Data minimisation (CLAUDE.md C8, DM-01):** keep only what is needed. The parent's email is the only personal field the login needs.
- **No lock-in (CLAUDE.md C6):** every external dependency sits behind an interface.
- **Users:** parents in Flanders today (product brief v2, 31 Oct 2026). Therapists and schools come later, so a workspace or organisation model must stay possible (DM-04).
- **Standing rules:** no paid services, accounts or secrets without Johan's yes.

### Options considered

**(a) An auth library inside the API, using our own PostgreSQL.** Better Auth 1.7.14 (MIT), with its magic link plugin and the `@better-auth/passkey` plugin. The passkey plugin is built on SimpleWebAuthn. Better Auth documents a Fastify integration.
- For: no extra service and no extra processor. User data stays in the app database, so backups, deletion, export and the 12-month purge cover it without extra work. Magic links are consumed on the first use. Tokens can be stored hashed (`storeToken: "hashed"`). Rate limits are built in. No cost.
- Against: we own security patching and configuration. A young library can change between versions, so we pin it and check the changelog before each upgrade. Some defaults need changing for our needs: the 5-minute link lifetime, plain token storage, and the IP address and user agent stored on sessions.

**(b) Hand-rolled magic link plus SimpleWebAuthn 14.0.3 (MIT) for passkeys.**
- For: the smallest possible dependency surface and full control of the tables.
- Against: we would write and maintain sessions, CSRF protection, rate limits, token rotation and account linking ourselves. That is the riskiest code for a small team to own.

**(c) A self-hosted identity server on our EU host: Keycloak, Zitadel, Ory Kratos or Hanko.**
- For: a mature product, and a later path to single sign-on for schools.
- Against:
  - Each one is another service to run, patch, back up and monitor, next to a modular monolith that otherwise has one API.
  - Keycloak and Zitadel have no built-in magic link login in their standard login screens. Zitadel's own issue tracker says it must be built with its Session API and a custom login screen.
  - Hanko's backend is AGPLv3 and Go. Running it unchanged is fine, but it is one more licence to track.
  - Deletion and export must cross two systems.

**(d) An EU-hosted managed provider: Hanko Cloud or Zitadel Cloud (EU region).**
- For: least operations work, and passkeys are well supported.
- Against:
  - It adds a processor that holds every parent's email, which needs a DPA and a register entry.
  - Hanko Cloud stores data in Germany and runs on AWS Frankfurt (per its DPA and European Alternatives). Zitadel Cloud's EU region runs on Google Cloud europe-west3. Both depend on a US hyperscaler, which ADR-0005 keeps out of the MVP.
  - Paid tiers above the free plans, and an account to create.
  - Export and deletion go through the provider's API.

**(e) A US managed provider: Auth0, Clerk, or Supabase Auth hosted.** Excluded by ADR-0005 and ADR-0051 for the MVP. Listed only for completeness.

## Decision

Accepted: option (a). Login runs inside the API's `accounts` module with Better Auth (pinned version, magic link and passkey plugins). It uses the app's own PostgreSQL and is hidden behind an `AuthService` interface. Email goes out through an `EmailSender` adapter, with a dev mailbox in development and tests.

Settings that S-19 must apply and test:

1. **Magic links:**
   - They expire after 15 minutes (the library default is 5), per A1.
   - They work only once.
   - Tokens are stored hashed.
   - Rate limits cover both requesting and verifying a link.
2. **No account probing:** the login screen gives the same answer whether or not an email is known.
3. **Passkeys:** a parent can add one only after logging in with a magic link. Passkeys are never required. Losing a passkey always falls back to the magic link.
4. **No passwords and no social login:** the password and social providers stay switched off (ADR-0051).
5. **Sessions:**
   - The session cookie is httpOnly, Secure and SameSite=Lax.
   - Sessions last 30 days with a sliding refresh, per A2.
   - Logging out revokes the session on the server.
6. **Data minimisation:**
   - The user record holds the email, a verified flag, timestamps and the user's language. The name field stays empty.
   - IP address and user agent are not stored, per A3.
   - Logs never contain an email address, a token or a link.
7. **Retention:**
   - Account deletion removes the user, sessions, passkeys and pending links in the same transaction as the rest of the account's data (PRV-05).
   - A last-login timestamp feeds the 12-month inactivity purge.
   - Export-my-data includes the account record and the list of passkeys, without keys or tokens.
8. **EU only:**
   - The auth code and its tables run on the EU host from ADR-0005. No outside identity provider is called.
   - The only outside processor in the login flow is the email sender, picked under PRV-04 (A4, still open).
9. **Interfaces (C6):**
   - Callers use `AuthService` (current user, require login, log out) and never import Better Auth directly.
   - If the library has to go, option (b) can replace it behind the same interface. Users then log in again with a magic link, and passkeys stay valid if their public keys are migrated.

## Consequences

- **What gets easier:**
  - One service and one database, so backups, deletion, export and the inactivity purge cover login data without extra work.
  - No auth processor in the register.
  - Nothing to pay for.
  - The dev stack needs no new container if the dev mailbox writes to the log or to memory.
- **What gets harder:**
  - We own the security of login: pinned versions, a review of the changelog and security advisories before each upgrade, and tests for expiry, single use, rate limits and session revocation.
  - The library's tables live in the `accounts` module, and its migrations must go through our migration runner.
- **What this ADR requires:**
  - S-19 adds the `AuthService` interface, the Better Auth setup with the settings above, and an `EmailSender` interface with a dev mailbox.
  - Tests for every numbered setting above.
  - A new row in the privacy data inventory for the account email and passkey public keys.
  - No real email provider, domain or secret is created in S-19.
- **Later:**
  - School and therapist workspaces (DM-04) can use the library's organisation features or our own workspace tables. That choice comes with the first workspace story.
  - Single sign-on for schools, if it is ever needed, gets its own ADR.
- **Follow-ups:**
  - Pick the email provider (A4).
  - Set the production secrets when the EU host exists. Johan creates them.
  - Recheck the library version and its advisories before the beta.

## Decisions recorded (Johan, 31 Oct 2026 11:01 CET)

- **A1. Link lifetime:** 15 minutes.
- **A2. Session lifetime:** 30 days with a sliding refresh.
- **A3. IP address and user agent on sessions:** not stored in the MVP.
- **A4. Email provider for login links: OPEN.** It waits until the public name and domain exist. It then needs a processor register entry, a DPA, a sending domain and an account Johan creates. Candidates to compare on their official pages: Scaleway Transactional Email, Brevo and Mailjet (EU processing UNVERIFIED). Until then only the dev mailbox exists, and no real email is sent.
- **A5. Dev mailbox:** a log or in-memory mailbox. No Mailpit container.
- **A6. Sign-up:** open sign-up. Any email creates an account on first login.
- **A7. Account recovery:** no self-service email change in the MVP. Support changes the email after a manual check, and the support rules for that check are still to be written.
- **A8. Library:** Better Auth, at a pinned version.

## Sources

- **Repo:** ADR-0005, ADR-0007, ADR-0008, ADR-0051, ADR-0054, ADR-0055, CLAUDE.md C6 and C8, `docs/backlog.md` S-19.
- **Box:** product brief v2 (31 Oct 2026).
- **Better Auth docs** (better-auth.com, read 31 Oct 2026): the magic link plugin (single-use, `expiresIn` default 300 s, `storeToken`, rate limits), the passkey plugin (SimpleWebAuthn) and the Fastify integration.
- **npm registry, 31 Oct 2026:** better-auth 1.7.14 (MIT), @better-auth/passkey 1.7.14 (MIT), @simplewebauthn/server 14.0.3 (MIT).
- **Hanko:** FAQ and DPA (AGPLv3 backend; cloud data stored in Germany), and European Alternatives (AWS Frankfurt).
- **Zitadel:** data region help page (EU region on Google Cloud europe-west3), and GitHub issue #6099 (magic link not in the hosted login).
