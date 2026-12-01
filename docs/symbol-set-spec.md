# Symbol set spec

Decisions: PIC-01, PIC-02, PIC-03, PIC-05, PIC-07, PIC-08, PIC-10, BE-05.

## 1. Concepts and symbols

- A **concept** is a language-neutral idea with a stable ID: `hygiene.brush-teeth`, `sport.swimming-lesson`. Format: `<category>.<name>` in lowercase ASCII with hyphens (pattern in `packages/schema/routine.schema.json#/$defs/conceptId`). Concept IDs are never reused or renamed. To retire one, mark it deprecated and point to its replacement.
- A **symbol** is one asset in one imported version of one set. Its key is `(setId, setVersion, symbolId)`.
- Symbols map to one or more concepts. Routines and per-child memory store the concept ID and the symbol reference. Swapping the set keeps the concept and looks up a new symbol.

## 2. Storage

| Table | Key | Contents |
|---|---|---|
| `concepts` | `concept_id` | category, part-of-day tags, deprecated flag, replaced_by |
| `concept_labels` | `concept_id, locale` | canonical label per locale, synonyms, review status |
| `symbol_sets` | `set_id, set_version` | name, licence, attribution text, `commercial_use_cleared`, import date, source checksum |
| `symbols` | `set_id, set_version, symbol_id` | record per `packages/schema/symbol.schema.json` (JSONB) |
| `symbol_concepts` | `set_id, set_version, symbol_id, concept_id` | mapping, mapping confidence, reviewed flag |
| `symbol_embeddings` | `set_id, set_version, symbol_id, locale` | pgvector embedding, embedding model ID, index version |

Assets go to the symbol bucket at `symbols/<setId>/<setVersion>/<symbolId>.<ext>`. Asset files are immutable per version. The record's `asset.path` holds that full path; the object key inside the `symbols` bucket is the part after `symbols/`, and the object carries its SHA-256 in metadata.

The tables are created by `packages/symbols/migrations/0001_symbol_library.sql` (`pnpm db:migrate`). `symbol_embeddings.embedding` is a `vector` without a fixed dimension; `dimensions` is stored per row and the ANN index per model comes with S-09. `symbol_concepts.method` is `adapter`, `keyword` or `embedding`.

## 3. Import script contract

`pnpm symbols:import --set <setId> --version <setVersion> --source <path>`

1. Reads the bundle from a local path. The bundle is downloaded by a human; no runtime fetching (PIC-02).
2. Validates every record against `packages/schema/symbol.schema.json` (`validateSymbol()` from `@picto/schema`). Any invalid record fails the import.
3. Writes assets with SHA-256, writes records, keyword lists per locale, tags.
4. Maps symbols to concepts: exact keyword match to `concept_labels` first, then embedding similarity proposals with `reviewed = false`. Unreviewed mappings below a threshold are not used by retrieval.
5. Computes embeddings with the pinned embedding model (PIC-05).
6. Writes `imports/<setId>-<setVersion>-report.json`: counts, unmapped symbols, concepts without symbols per locale, licence summary.
7. Idempotent: rerunning with the same version and checksum changes nothing.

How S-05 implements this (`packages/symbols/src/import.ts`, shared by every adapter):

- The adapter only reads its bundle into a `SymbolBundle`; the shared pipeline does the rest.
- Mapping: concept IDs the adapter supplies are used as is (`method: adapter`, reviewed only if the adapter says so). Otherwise exact keyword match against `concept_labels` of the same language, after NFC and locale lower-casing (`method: keyword`, `reviewed: false`). A symbol with no concept is listed as unmapped and not stored, since a record needs at least one concept.
- The source checksum is a SHA-256 over the set info and every symbol (asset hash, concepts, keywords, tags) in a canonical order. Same version and checksum: nothing is written. Same version, other checksum: the import fails; import the new bundle under a new version.
- Assets are written before the database transaction. Their writes are idempotent, so a run that failed halfway can simply be rerun.
- Set versions and symbol IDs must match `^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.(?!\.))*$`, because they become object keys, public URLs and file names. Adapters turn other source names into such IDs. Keywords are NFC, trimmed and whitespace-collapsed.
- The report describes what is stored (records and mappings read back from the database), not what this run computed. `mappingsOutOfDate` lists symbols whose mapping would differ under the current concept list, for example after a label review adds a synonym; stored mappings stay as imported until the set is imported under a new version.
- The report contains no run-specific data, so a rerun writes the same file. Report files are gitignored; attach them to the PR when a mapping review needs them.
- Step 5 (embeddings) is not part of the import yet: the report lists them as `pending`. S-09 adds the pieces (`buildVectorIndex` in `packages/retrieval`, `SymbolEmbeddingStore` here, migration `0002_symbol_embedding_builds.sql`), but no embedding model is chosen, so the import does not call them (open questions S09-1 and S09-11). Until then the dev index is built separately by `pnpm symbols:index`: `buildVectorIndex` for every enabled set and every registry default locale, idempotent (`unchanged` when model and index version match). Drafts answer 503 until it has run. Each build of a set version and locale records the embedding model ID, an index version and the vector dimension in `symbol_embedding_builds`; every `symbol_embeddings` row must belong to that build (foreign key), and retrieval refuses a build whose model or index version does not match, so a model change forces a rebuild.
- The CLI first upserts `evals/concepts/mvp-concepts.json` into `concepts` and `concept_labels`; unchanged rows are not rewritten.

## 4. Licence fields

Every symbol record has `licence.spdxOrName`, `licence.attribution`, `licence.sourceUrl` and `licence.commercialUseCleared`.

- Sclera: `CC-BY-NC-2.0-BE`, `commercialUseCleared: false` until a signed agreement (none possible today, section 6). Attribution "Pictogrammen: Sclera vzw, www.sclera.be", as Sclera's copyright page asks (ADR-0085); the credits page lists the set. A signed agreement may change the wording under a new set version.
- Release gate: a production build fails if any enabled set has `commercialUseCleared: false`.

How S-07 implements this:

- Enabled sets are configuration per deployment profile in `config/symbol-sets.json` (`development`, `test`, `staging`, `production`; each has `release` and `enabledSets: [{ setId, setVersion }]`). The API picks its profile from `PICTO_ENV` (default `development`).
- `pnpm symbols:licence-check [--profile <p>]` (default `PICTO_ENV`, then `development`) reads the profile's sets and their licences from `PICTO_DATABASE_URL`. In a release profile it exits 1 when an enabled set has `commercialUseCleared: false` on its `symbol_sets` row or on any symbol record, when an enabled set is not imported, or when no set is enabled. In other profiles it prints the same findings as warnings and exits 0, so dev (Sclera since S-06) and test (fixture set) keep working with uncleared sets.
- `SymbolLibrary.attribution(refs)` returns one `AttributionLine` per distinct credit (set ID, set version, attribution text, licence, source URL) in the order the refs first use it, from each record's own licence. Unknown refs throw `SymbolNotFoundError`.
- The credits page (`/credits` in the web app) reads `GET /v1/credits`: every enabled, imported set with name, version, licence, attribution and source URL, in config order.
- Photos uploaded by parents carry no licence footer and stay private.

## 5. Adapter checklist for a new set

1. Licence confirmed in writing and recorded in an ADR.
2. Adapter in `packages/symbols/adapters/<setId>/` with the importer and a fixture bundle of at least 20 symbols.
3. Concept mapping review for the MVP concept list (`evals/concepts/mvp-concepts.json`).
4. Retrieval eval run for every enabled locale.
5. Attribution footer and credits page checked in golden PDFs.

## 6. Sclera rights risk

Per the KBO, Sclera vzw is dissolved (liquidation closed 5 Jun 2026). Who holds the rights to the Sclera pictograms today is UNVERIFIED. Consequences for the build:

- **Update 2 Nov 2026 (S-06):** Johan decided to use the Sclera pictograms for the **development version only**, under the public licence CC BY-NC 2.0 BE (non-commercial, attribution). The operator records this decision in an ADR. The adapter is in `packages/symbols/adapters/sclera/` (set ID `sclera`, default version `nl-2026-11-02`) and the `development` profile in `config/symbol-sets.json` enables it. A public or paid release on Sclera stays **blocked**: Sclera vzw is dissolved, so nobody can sign the commercial agreement (PIC-08). The licence gate enforces this: the adapter fixes `commercialUseCleared: false`, so every release profile refuses the set (`pnpm symbols:licence-check`).
- Sclera licence fields, fixed in the adapter and never read from the bundle: `spdxOrName` `CC-BY-NC-2.0-BE`, attribution `Pictogrammen: Sclera vzw, www.sclera.be` (Sclera's copyright page asks for www.sclera.be as the source; the footer adds the licence, so a page prints "Pictogrammen: Sclera vzw, www.sclera.be (CC-BY-NC-2.0-BE)"), `sourceUrl` `https://www.sclera.be/nl/picto/copyright`, `commercialUseCleared` false, `modificationAllowed` false. Images are stored byte for byte and tagged `colour: bw`.
- Import: a human downloads the bundle outside the repo (PIC-02), then `pnpm symbols:import --set sclera --version nl-2026-11-02 --source <bundle dir>`. `--source` is required (no bundle in the repo); a missing directory, a mapped file missing from the bundle, a non-PNG file or two files with one symbol ID fail the import. `pnpm render ... --rebind --symbol-source <bundle dir>` renders with the development set in memory (`--profile test` uses the placeholder set instead). A dev database needs this import and `pnpm symbols:index` once before `pnpm dev`, or every step stays unresolved. No Sclera image is committed; tests use synthetic PNGs with Sclera-like names.
- Concept mapping: `packages/symbols/adapters/sclera/concept-map.json` maps each MVP concept to one Sclera file (163 of 174; 11 unmapped). Imported with `mappingReviewed: false`; the human review is open (`docs/symbol-sets/sclera-concept-map.md`).
- The `test` profile (CI) stays on the fixture set: CI has no Sclera bundle.
- Development before S-06 used a fixture set (`packages/symbols/adapters/fixture/`) of hand-made or CC0 placeholder symbols mapped to the MVP concept list, so retrieval, renderer and evals can be built and tested. As built in S-05: one generated SVG per concept (category colour, category shape, dot code; no text), licence `CC0-1.0`, `commercialUseCleared: false` so the release gate never ships it. `pnpm --filter @picto/symbols fixture:generate` rebuilds the bundle from the concept list; a test fails on drift.
- The set-neutrality test (`packages/symbols/src/set-neutrality.test.ts`) fails when code outside `packages/symbols/adapters/` names a set from `adapters/index.ts`. Distinctive set names (`BRAND_SET_NAMES`, every known name except the fixture ID) are flagged anywhere in code, also once they have an adapter.
- Nothing outside `packages/symbols/adapters/<setId>/` may know which set is active. A different launch set (for example Mulberry) must be a config change plus an import.

## 7. Open

Sclera bundle format, confirmed on the first download (2 Nov 2026, `picto_nl.zip`): a flat folder of 11,487 PNG files, 283x283 greyscale, white drawing on a black background, the Dutch Sclera word as the file name (for example `tanden poetsen.png`, `WC.png`; a few `.PNG` in upper case, a few names with accents, already NFC). Variants carry a number (`afdrogen 2.png`); `rood` and `kruis rood` variants mean "not allowed"; `groen` and `leeg` variants and step series (`stap 1`) also exist. There is no manifest: the adapter's concept map is the only metadata. Only the Dutch bundle is used so far. Whether symbols may be recoloured, inverted or cropped still depends on the Sclera terms (legal check, PIC-07); until then `modificationAllowed` stays false (open question S06-3).
