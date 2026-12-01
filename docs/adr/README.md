# Architecture Decision Records

One record per decision in the technical decision register (technical-decisions-2026-10-30.md). Format: MADR (context, decision, consequences). Status of all records below: Accepted, 30 Oct 2026. All 81 register items are decided (47 MVP-blocking, 34 non-blocking); several accepted decisions still carry a follow-up, listed in ../open-questions.md.

To change a decision, write a new ADR with status Accepted and set the old one to `Superseded by ADR-NNNN`. Never edit the decision text of an accepted ADR in place.

| ADR | Register ID | MVP-blocking | Title |
|---|---|---|---|
| [ADR-0001](0001-plt-01-pwa-on-a-responsive-web-app.md) | PLT-01 | Yes | PWA on a responsive web app |
| [ADR-0002](0002-plt-02-react-and-typescript-strict-frontend.md) | PLT-02 | Yes | React and TypeScript strict frontend |
| [ADR-0003](0003-plt-03-capture-on-phone-layout-and-print-on-desktop.md) | PLT-03 | No | Capture on phone, layout and print on desktop |
| [ADR-0004](0004-plt-04-live-tablet-view-out-of-mvp-data-model-ready-for-it.md) | PLT-04 | No | Live tablet view out of MVP, data model ready for it |
| [ADR-0005](0005-be-01-eu-owned-hosting-provider-picked-after-gpu-check.md) | BE-01 | Yes | EU-owned hosting provider, picked after GPU check |
| [ADR-0006](0006-be-02-typescript-backend-python-only-if-model-serving-needs-it.md) | BE-02 | Yes | TypeScript backend, Python only if model serving needs it |
| [ADR-0007](0007-be-03-modular-monolith.md) | BE-03 | Yes | Modular monolith |
| [ADR-0008](0008-be-04-postgresql-with-jsonb-and-pgvector.md) | BE-04 | Yes | PostgreSQL with JSONB and pgvector |
| [ADR-0009](0009-be-05-public-symbol-bucket-private-user-bucket-eu-only.md) | BE-05 | Yes | Public symbol bucket, private user bucket, EU-only |
| [ADR-0010](0010-be-06-db-backed-job-queue.md) | BE-06 | No | DB-backed job queue |
| [ADR-0011](0011-llm-01-llm-parses-to-structured-steps-only.md) | LLM-01 | Yes | LLM parses to structured steps only |
| [ADR-0012](0012-llm-02-self-hosted-model-first-provider-agnostic-fallbacks.md) | LLM-02 | Yes | Self-hosted model first, provider-agnostic fallbacks |
| [ADR-0013](0013-llm-03-shortlist-mistral-llama-and-qwen-open-models-pick-by-eval.md) | LLM-03 | Yes | Shortlist Mistral, Llama and Qwen open models, pick by eval |
| [ADR-0014](0014-llm-04-constrained-decoding-locally-tool-calling-for-hosted-one-sha.md) | LLM-04 | Yes | Constrained decoding locally, tool calling for hosted, one shared schema |
| [ADR-0015](0015-llm-05-ollama-or-llama-cpp-in-dev-vllm-in-production-if-load-requir.md) | LLM-05 | Yes | Ollama or llama.cpp in dev, vLLM in production if load requires |
| [ADR-0016](0016-llm-06-two-stage-harness-with-versioned-prompts.md) | LLM-06 | Yes | Two-stage harness with versioned prompts |
| [ADR-0017](0017-llm-07-temperature-0-fixed-seed-and-cache-keyed-on-input-and-prompt.md) | LLM-07 | No | Temperature 0, fixed seed and cache keyed on input and prompt version |
| [ADR-0018](0018-llm-08-edit-by-instruction-returns-a-patch.md) | LLM-08 | No | Edit by instruction returns a patch (addenda 2 Nov 2026: prompts `edit-patch@1.0.0` and `edit-patch@1.1.0`) |
| [ADR-0019](0019-llm-09-closed-vocabulary-plus-a-light-label-check.md) | LLM-09 | No | Closed vocabulary plus a light label check |
| [ADR-0020](0020-stt-01-self-hosted-whisper-class-stt.md) | STT-01 | Yes (for voice input) | Self-hosted Whisper-class STT |
| [ADR-0021](0021-stt-02-account-language-default-auto-detect-as-hint.md) | STT-02 | No | Account language default, auto-detect as hint |
| [ADR-0022](0022-stt-03-upload-audio-delete-right-after-transcription.md) | STT-03 | Yes | Upload audio, delete right after transcription |
| [ADR-0023](0023-stt-04-llm-post-correction-for-custom-vocabulary-in-mvp.md) | STT-04 | No | LLM post-correction for custom vocabulary in MVP |
| [ADR-0024](0024-pic-01-sclera-as-launch-symbol-set.md) | PIC-01 | Yes | Sclera as launch symbol set |
| [ADR-0025](0025-pic-02-adapter-per-symbol-set-assets-stored-locally-and-versioned.md) | PIC-02 | Yes | Adapter per symbol set, assets stored locally and versioned |
| [ADR-0026](0026-pic-03-concept-layer-with-stable-concept-ids-and-tags.md) | PIC-03 | Yes | Concept layer with stable concept IDs and tags |
| [ADR-0027](0027-pic-04-hybrid-retrieval-child-memory-first-pick-1-of-3-when-unsure.md) | PIC-04 | Yes | Hybrid retrieval, child memory first, pick 1 of 3 when unsure |
| [ADR-0028](0028-pic-05-self-hosted-multilingual-embedding-model.md) | PIC-05 | Yes | Self-hosted multilingual embedding model |
| [ADR-0029](0029-pic-06-per-child-memory-with-account-default.md) | PIC-06 | No | Per-child memory with account default |
| [ADR-0030](0030-pic-07-per-symbol-licence-data-pdf-footer-and-credits-page.md) | PIC-07 | Yes | Per-symbol licence data, PDF footer and credits page |
| [ADR-0031](0031-pic-08-request-sclera-commercial-terms-now.md) | PIC-08 | No (Yes for a Sclera-based launch) | Request Sclera commercial terms now |
| [ADR-0032](0032-pic-09-photo-upload-as-is-plus-crop-in-mvp.md) | PIC-09 | No | Photo upload as-is plus crop in MVP |
| [ADR-0033](0033-pic-10-plan-adapters-only-for-other-national-sets.md) | PIC-10 | No | Plan adapters only for other national sets |
| [ADR-0034](0034-i18n-01-all-22-latin-script-eu-languages-in-the-pipeline-switched-on.md) | I18N-01 | Yes | All 22 Latin-script EU languages in the pipeline, switched on per eval pass |
| [ADR-0035](0035-i18n-02-icu-messageformat-with-files-in-repo-llm-drafts-plus-native-.md) | I18N-02 | Yes | ICU MessageFormat with files in repo, LLM drafts plus native review |
| [ADR-0036](0036-i18n-03-script-agnostic-code-greek-and-cyrillic-smoke-tests-now.md) | I18N-03 | Yes (architecture), No (shipping) | Script-agnostic code, Greek and Cyrillic smoke tests now |
| [ADR-0037](0037-i18n-04-no-rtl-now-logical-css-properties-and-a-direction-field.md) | I18N-04 | No | No RTL now, logical CSS properties and a direction field |
| [ADR-0038](0038-i18n-05-locale-formats-from-cldr-with-override.md) | I18N-05 | No | Locale formats from CLDR with override |
| [ADR-0039](0039-i18n-06-nfc-plus-accent-insensitive-search-with-locale-collation.md) | I18N-06 | No | NFC plus accent-insensitive search with locale collation |
| [ADR-0040](0040-pdf-01-typst-renderer-pinned-version.md) | PDF-01 | Yes | Typst renderer, pinned version |
| [ADR-0041](0041-pdf-02-json-parameters-into-code-templates.md) | PDF-02 | Yes | JSON parameters into code templates |
| [ADR-0042](0042-pdf-03-attribution-footer-on-every-page.md) | PDF-03 | Yes | Attribution footer on every page |
| [ADR-0043](0043-pdf-04-child-friendly-font-with-eu-latin-greek-and-cyrillic-noto-fa.md) | PDF-04 | Yes | Child-friendly font with EU Latin, Greek and Cyrillic, Noto fallback |
| [ADR-0044](0044-pdf-05-a4-letter-a5-and-custom-cut-lines-and-safe-margins.md) | PDF-05 | Yes | A4, Letter, A5 and custom, cut lines and safe margins |
| [ADR-0045](0045-pdf-06-colour-plus-greyscale-safe-mode-in-mvp-if-the-set-allows.md) | PDF-06 | No | Colour plus greyscale-safe mode in MVP if the set allows |
| [ADR-0046](0046-pdf-07-preview-as-rasterised-pdf-pages-debounced.md) | PDF-07 | No | Preview as rasterised PDF pages, debounced |
| [ADR-0047](0047-dm-01-core-entities-with-nullable-workspace-id.md) | DM-01 | Yes | Core entities with nullable workspace ID |
| [ADR-0048](0048-dm-02-versioned-routine-json-schema-in-its-own-package.md) | DM-02 | Yes | Versioned routine JSON Schema in its own package |
| [ADR-0049](0049-dm-03-edit-history-plus-named-snapshots.md) | DM-03 | No | Edit history plus named snapshots |
| [ADR-0050](0050-dm-04-child-nickname-and-optional-age-band-no-diagnosis.md) | DM-04 | Yes | Child nickname and optional age band, no diagnosis |
| [ADR-0051](0051-prv-01-email-magic-link-with-optional-passkeys-eu-hosted-auth.md) | PRV-01 | Yes | Email magic link with optional passkeys, EU-hosted auth |
| [ADR-0052](0052-prv-02-contract-for-core-service-explicit-consent-where-health-infe.md) | PRV-02 | Yes | Contract for core service, explicit consent where health inference is likely |
| [ADR-0053](0053-prv-03-light-privacy-assessment-now-full-dpia-before-paid-launch.md) | PRV-03 | Yes (for beta with real users) | Light privacy assessment now, full DPIA before paid launch |
| [ADR-0054](0054-prv-04-outside-processors-with-dpas-child-data-leaves-the-eu-only-w.md) | PRV-04 | Yes | Outside processors with DPAs, child data leaves the EU only with opt-in |
| [ADR-0055](0055-prv-05-retention-voice-deleted-user-controlled-data-12-month-inacti.md) | PRV-05 | Yes | Retention: voice deleted, user-controlled data, 12-month inactive purge |
| [ADR-0056](0056-prv-06-user-data-for-model-improvement-only-opt-in-and-anonymised.md) | PRV-06 | No | User data for model improvement only opt-in and anonymised |
| [ADR-0057](0057-prv-07-planning-and-printing-tool-no-therapy-claims-ai-act-check.md) | PRV-07 | Yes (marketing copy) | Planning and printing tool, no therapy claims, AI Act check |
| [ADR-0058](0058-a11y-01-wcag-2-2-aa-for-the-parent-app.md) | A11Y-01 | No | WCAG 2.2 AA for the parent app |
| [ADR-0059](0059-a11y-02-text-voice-and-visual-picker-all-first-class.md) | A11Y-02 | No | Text, voice and visual picker all first-class |
| [ADR-0060](0060-a11y-03-fixed-readability-rules-with-limited-overrides.md) | A11Y-03 | No | Fixed readability rules with limited overrides |
| [ADR-0061](0061-off-01-offline-viewing-and-re-printing-of-saved-pdfs.md) | OFF-01 | No | Offline viewing and re-printing of saved PDFs |
| [ADR-0062](0062-mon-01-pricing-decided-after-the-fake-door-test-generic-entitlement.md) | MON-01 | No (Yes for paid launch) | Pricing decided after the fake-door test, generic entitlements |
| [ADR-0063](0063-mon-02-compare-mollie-and-stripe-on-official-fee-pages-then-pick.md) | MON-02 | No | Compare Mollie and Stripe on official fee pages, then pick |
| [ADR-0064](0064-mon-03-per-user-quotas-for-llm-and-stt.md) | MON-03 | No | Per-user quotas for LLM and STT |
| [ADR-0065](0065-anl-01-self-hosted-privacy-first-analytics-no-personal-data-in-even.md) | ANL-01 | No | Self-hosted privacy-first analytics, no personal data in events |
| [ADR-0066](0066-anl-02-core-quality-metrics.md) | ANL-02 | No | Core quality metrics |
| [ADR-0067](0067-qa-01-unit-integration-e2e-and-golden-file-pdf-tests.md) | QA-01 | Yes | Unit, integration, e2e and golden-file PDF tests |
| [ADR-0068](0068-qa-02-per-language-llm-and-retrieval-eval-sets-dutch-first.md) | QA-02 | Yes | Per-language LLM and retrieval eval sets, Dutch first |
| [ADR-0069](0069-qa-03-stt-eval-set-with-wer-target-per-language.md) | QA-03 | Yes (for voice) | STT eval set with WER target per language |
| [ADR-0070](0070-qa-04-visual-diff-in-ci-plus-byte-identical-pdfs-within-one-render.md) | QA-04 | Yes | Visual diff in CI plus byte-identical PDFs within one renderer version |
| [ADR-0071](0071-qa-05-therapist-or-participate-autisme-review-before-public-beta.md) | QA-05 | No | Therapist or Participate Autisme review before public beta |
| [ADR-0072](0072-dev-01-monorepo.md) | DEV-01 | Yes | Monorepo |
| [ADR-0073](0073-dev-02-private-github-repository.md) | DEV-02 | Yes | Private GitHub repository |
| [ADR-0074](0074-dev-03-ci-gates-on-every-pr-evals-on-prompt-and-retrieval-paths.md) | DEV-03 | Yes | CI gates on every PR, evals on prompt and retrieval paths |
| [ADR-0075](0075-dev-04-docker-images-staging-and-production-infra-as-code.md) | DEV-04 | Yes | Docker images, staging and production, infra as code |
| [ADR-0076](0076-dev-05-claude-md-adrs-and-issue-templates-with-acceptance-criteria.md) | DEV-05 | Yes | CLAUDE.md, ADRs and issue templates with acceptance criteria |
| [ADR-0077](0077-ops-01-self-hosted-or-eu-saas-monitoring-with-pii-scrubbing.md) | OPS-01 | No | Self-hosted or EU SaaS monitoring with PII scrubbing |
| [ADR-0078](0078-ops-02-encrypted-backups-in-a-second-eu-location-rpo-1-hour-rto-4-h.md) | OPS-02 | No | Encrypted backups in a second EU location, RPO 1 hour, RTO 4 hours |
| [ADR-0079](0079-ops-03-support-by-email-with-grok-triage-help-centre-later.md) | OPS-03 | No | Support by email with Grok triage, help centre later |
| [ADR-0080](0080-ops-04-grok-as-product-owner-assistant-now-ops-after-launch.md) | OPS-04 | No | Grok as product owner assistant now, ops after launch |
| [ADR-0081](0081-ops-05-model-prompt-and-symbol-set-changes-need-an-eval-pass-and-an.md) | OPS-05 | No | Model, prompt and symbol-set changes need an eval pass and an ADR |
| [ADR-0082](0082-new-dev-only-placeholder-symbol-set.md) | new | No | Dev-only placeholder symbol set and an interim eval check for symbols and LLM until the eval runner exists (Accepted 31 Oct 2026; addendum 28 Nov 2026: set version 1.1.0) |
| [ADR-0083](0083-prv-01-auth-component-magic-link-and-passkeys.md) | PRV-01 | Yes | Authentication component for magic link and passkeys (Accepted 31 Oct 2026) |
| [ADR-0084](0084-new-swap-keeps-step-concept-cross-concept-child-memory.md) | new | No | A swap keeps the step's concept, child memory may hold a picture of another concept (Accepted 1 Nov 2026) |
| [ADR-0085](0085-new-sclera-for-development-under-cc-by-nc.md) | new | No | Sclera pictograms for the development version under CC BY-NC 2.0 BE (Accepted 2 Nov 2026) |
| [ADR-0086](0086-new-self-hosted-thinking-off.md) | new | No | Self-hosted model thinking off by configuration (Accepted 28 Nov 2026) |
| [ADR-0087](0087-new-tailwind-and-shadcn-for-the-web-app.md) | new | No | Tailwind CSS and shadcn/ui for the web app (Accepted 28 Nov 2026) |
| [ADR-0088](0088-new-transition-concepts.md) | new | No | Four transition concepts in the concept list (Accepted 30 Nov 2026) |
| [ADR-0089](0089-new-bring-your-own-ai-key.md) | new | No | Bring your own AI key: Claude, Grok or Gemini per parent, after the non-EU opt-in (Proposed 30 Nov 2026) |

Template for new records: [template.md](template.md).
