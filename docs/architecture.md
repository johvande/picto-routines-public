# Architecture

Status: draft for the MVP, 30 Oct 2026. Sources: the ADRs for BE-01 to BE-06, LLM-01 to LLM-09, STT-01 to STT-04, PIC-01 to PIC-10, PDF-01 to PDF-07, PRV-04, DEV-04, OPS-01 and OPS-02 (index in `adr/README.md`).

## 1. Module diagram

```mermaid
flowchart LR
  subgraph Browser["Parent device (PWA)"]
    WEB[apps/web]
  end
  subgraph EU["EU boundary: EU-owned provider, EU-only regions"]
    API[apps/api: modular monolith]
    subgraph Modules
      ROU[routines]
      LLM[llm]
      STT[stt]
      SYM[symbols]
      RET[retrieval]
      REN[renderer]
      ACC[accounts]
      PRV[privacy]
      JOB[jobs]
      ENT[entitlements]
    end
    PG[(PostgreSQL + JSONB + pgvector)]
    PUB[(Symbol bucket, public or EU CDN)]
    PRIV[(Private bucket: photos, PDFs)]
    MODEL[Self-hosted LLM server: Ollama dev, vLLM prod]
    EMB[Embedding server]
    WHISPER[STT server, Whisper-class]
    TYPST[Typst, pinned]
  end
  subgraph Outside["Outside the EU boundary (opt-in only)"]
    OR[OpenRouter]
    OAI[OpenAI]
    GEM[Gemini]
    ANT[Anthropic]
  end
  MIS[Mistral API: region per DPA]
  WEB -->|HTTPS| API
  API --- Modules
  LLM --> MODEL
  LLM -.opt-in.-> OR & OAI & GEM & ANT
  LLM -.per DPA.-> MIS
  RET --> EMB
  STT --> WHISPER
  REN --> TYPST
  ROU & RET & ACC & JOB --> PG
  SYM --> PUB
  REN --> PRIV
```

The outside providers are drawn outside the EU box because their processing region is unverified. When a provider offers contractual EU processing, its adapter config can mark it `region: eu`, and then the opt-in rule does not apply to it. That classification is per provider and needs a DPA (PRV-04).

## 2. Module interfaces

Each module exports one interface from `index.ts`. Signatures below are the starting contract; refine them in the stories, and update this file in the same PR.

```ts
// packages/llm
interface LlmProvider {
  id: 'self-hosted' | 'openrouter' | 'openai' | 'gemini' | 'anthropic' | 'mistral';
  region: 'eu' | 'non-eu';
  supports: { constrainedDecoding: boolean; toolCalling: boolean; seed: boolean };
  complete(req: StructuredRequest): Promise<StructuredResult>; // validated against a JSON Schema
}
interface Harness {
  parseSteps(input: { text: string; locale: Locale; childId: Uuid }): Promise<ParsedSteps>; // stage 1 + 2
  // S-30: RoutinePatcher.propose (edit-patch@1.1.0); RoutinePatches.resolve fills pictures.
  editByInstruction(input: { routine: Routine; instruction: string }): Promise<RoutineEditPatch>;
}

// packages/stt
interface SttProvider { transcribe(audio: AudioRef, hint: { locale: Locale }): Promise<Transcript>; }

// packages/symbols (S-05; types in packages/symbols/src/types.ts)
interface SymbolSetAdapter {
  setId: string;
  // Reads the bundle from source.path (or the adapter's default), then runs the shared
  // pipeline importBundle(): validate, map to concepts, write assets + records + report.
  import(source: ImportSource, version: string): Promise<ImportReport>;
}
interface SymbolLibrary {
  get(ref: SetSymbolRef): Promise<SymbolMetadataRecord>; // throws SymbolNotFoundError
  conceptsFor(ref: SetSymbolRef): Promise<ConceptId[]>; // highest confidence first
  attribution(refs: SetSymbolRef[]): Promise<AttributionLine[]>; // S-07
}
// Behind them: SymbolRepository (PostgreSQL, in-memory fake) and AssetStore (S3, in-memory fake).
// Adapters are looked up by set ID in packages/symbols/adapters/index.ts; nothing else names a set.

// packages/retrieval
interface Retriever {
  match(step: { conceptHint?: ConceptId; label: string; locale: Locale }, ctx: { childId: Uuid; accountId: Uuid; setId: string })
    : Promise<{ symbol: SymbolRef; method: MatchMethod; confidence: number; candidates?: [Candidate, Candidate, Candidate] }>;
  remember(choice: { childId: Uuid; conceptId: ConceptId; symbol: SymbolRef }): Promise<void>;
}

// packages/renderer
interface Renderer {
  render(routine: Routine, opts: { templateVersion: string }): Promise<{ pdf: Uint8Array; sha256: string }>;
  preview(routine: Routine): Promise<PageImage[]>;
}
```

## 3. Main data flows

### 3.1 Voice to PDF

1. Web records audio and uploads it to `POST /v1/transcriptions` (private bucket, short TTL).
2. `stt` job transcribes with the EU STT server, saves the transcript, **deletes the audio**, and emits `transcript.ready`. A test asserts the object is gone.
3. Parent corrects the transcript in the UI.
4. `llm.parseSteps` (stage 1: canonical intents with concept hints; stage 2: localised labels plus a layout suggestion from the closed enum). Provider chosen by the router: self-hosted first; a non-EU fallback only if the user opted in.
5. `retrieval.match` per step: child memory, account default, hybrid search. Low confidence gives an `unresolved` step with 3 candidates.
6. Routine document saved as JSONB after schema validation. Prompt ID, model ID and `leftEu` saved in `provenance`.
7. Parent edits; each edit is a new version (DM-03).
8. `renderer.render` produces the PDF (pinned Typst and template version) into the private bucket. Export refuses routines with unresolved steps.

### 3.2 Edit by instruction

`llm.editByInstruction` returns a patch (`routine-patch.schema.json` 1.0.0 since S-30: add, remove, move and update ops on step IDs; no symbols). `POST /v1/children/:childId/routines/:routineId/patches` (body `{ baseVersion, instruction }`) asks the model, asks retrieval for the pictures of added or re-conceptualised steps, applies the patch on a copy and answers the patch, that copy and a `proposalId`; no routine is stored and the instruction is never kept (an in-memory proposal record keeps IDs, a patch digest and the model's provenance). The web app lists the change as a diff. `POST .../patches/apply` (body `{ baseVersion, patch, proposalId }`) accepts only a patch the server proposed, records the edit's provenance (`edit-instruction`, prompt, model, sticky `leftEu`), re-resolves the pictures, applies the same patch to the same version and stores the next version (append-only, DM-03); untouched steps are byte-identical. The pipeline reaches the routes as `RoutinePatchesPort` by shape (S05-11).

### 3.3 Symbol import

`pnpm symbols:import --set <setId> --version X` applies the migrations, seeds the MVP concept list, and runs the set's adapter: reads the downloaded bundle, writes assets to the symbol bucket, writes symbol records with licence data and concept mappings, and writes an import report. Embeddings are computed from S-09. Per ADR-0085 the `development` profile uses Sclera `nl-2026-11-02` (CC BY-NC 2.0 BE, non-commercial, `commercialUseCleared: false`), the `test` profile (CI) uses the fixture set 1.2.0, and `staging` and `production` enable no set until a set is commercially cleared. See `symbol-set-spec.md`.

### 3.4 Migrations

Each module that owns tables keeps plain SQL migrations in its package (`packages/symbols/migrations/`). The API's runner (`apps/api/src/db/migrate.ts`, `pnpm db:migrate`) applies them in order, each in its own transaction, and records them with their SHA-256 in `schema_migrations`; an applied file that changed is refused.

## 4. Deployment view

- Docker images per deployable: `web` (static PWA served by a small web server), `api` (includes job workers in a separate process mode), `llm-server`, `embedding-server`, `stt-server`, `postgres` (managed or self-run).
- Environments: local (docker compose), staging (deploy on merge to main), production (manual promote) (DEV-04).
- Infrastructure as code in `infra/` with OpenTofu. Provider module chosen after the GPU check (BE-01); keep provider-specific code inside one module.
- Backups: daily encrypted backups plus WAL archiving to a second EU location, RPO 1 hour, RTO 4 hours, tested restores (OPS-02).
- Monitoring: GlitchTip or Sentry self-hosted, or an EU-region SaaS with DPA; Prometheus and Grafana; PII scrubbing on (OPS-01).

## 5. EU boundary rules

| Data | Where it may go |
|---|---|
| Audio | API, private bucket (minutes), STT server. Nowhere else. |
| Transcript, labels, routines | API, PostgreSQL, EU model servers. Non-EU LLM providers only with per-user opt-in. |
| Photos | Private bucket, renderer. Never to an LLM in the MVP. |
| Symbol assets | Public bucket or EU CDN. No user data attached. |
| Analytics events | Self-hosted analytics, no personal data, no routine content. |
| Logs and errors | IDs only, PII scrubbed. |
