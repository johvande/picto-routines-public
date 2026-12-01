# Eval sets and thresholds

Decisions: QA-02, QA-03, QA-04, I18N-01, LLM-03, PIC-04, PRV-06, OPS-05, DEV-03.

## 1. Suites

| Suite | Location | What it checks | When it runs |
|---|---|---|---|
| `llm` | `evals/llm/<locale>/` | Step parsing (stage 1 and 2) | PRs touching `packages/llm`, prompts, model config; nightly |
| `retrieval` | `evals/retrieval/<locale>/` | Symbol match per step | PRs touching `packages/retrieval`, `packages/symbols`, imports, embedding model; nightly |
| `stt` | `evals/stt/<locale>/` | Word error rate | PRs touching `packages/stt` or STT config; weekly |
| `pdf` | `packages/renderer/golden/` | Visual diff and byte identity | Every PR |
| `smoke-scripts` | `evals/smoke/` | Greek and Bulgarian routines through the whole pipeline (no quality bar, must not crash, glyphs present) | Every PR |

## 2. Case format

`evals/llm/nl-BE/cases.jsonl`, one case per line:

```json
{"id":"nl-001","input":"Ochtend voor Lukas: opstaan, plassen, aankleden, ontbijt, tanden poetsen, jas aan, fiets naar school.",
 "expected":{"steps":[{"conceptId":"daily.get-up"},{"conceptId":"hygiene.toilet"},{"conceptId":"dressing.get-dressed"},{"conceptId":"meal.breakfast"},{"conceptId":"hygiene.brush-teeth"},{"conceptId":"dressing.coat-on"},{"conceptId":"travel.cycle-to-school"}],
 "partOfDay":"morning"},
 "tags":["morning","explicit-list"]}
```

Expectations are canonical (concept IDs), so one expected set serves every language after translation and native review (QA-02 option b).

Dutch first: 50 to 100 routines covering morning, after school, evening, weekend, outings, medical visits phrased neutrally, edits by instruction, code-switching (Dutch with French words), dialect words ("boterhammen"), times and durations.

STT cases: `evals/stt/<locale>/<id>.wav` (recorded by consenting adults, never by or of children unless separately consented) plus `<id>.txt` reference transcript.

## 3. Metrics

| Metric | Definition |
|---|---|
| Schema validity | Share of outputs that validate on first try (and after the one retry) |
| Step split accuracy | Share of cases with the exact expected step count and order |
| Concept accuracy | Share of steps whose concept matches expected |
| Symbol top-1 accuracy | Share of steps where retrieval's first symbol is an accepted symbol for the concept |
| Top-3 recall | Share of steps where an accepted symbol is in the 3 candidates |
| Consistency | Share of cases with identical output over 3 reruns, cache off |
| WER | Word error rate against the reference transcript |
| Latency p95 | End-to-end parse time per routine |

## 4. Thresholds

Johan sets the thresholds (QA-02). The values below are **proposed starting values** for his sign-off, and the CI gate reads them from `evals/thresholds.json`.

| Metric | Proposed to enable a locale | Proposed CI regression gate |
|---|---|---|
| Schema validity after retry | 100 percent | 100 percent |
| Step split accuracy | 90 percent | no drop over 2 points |
| Concept accuracy | 90 percent | no drop over 2 points |
| Symbol top-1 accuracy | 80 percent (brief target for acceptance without swap) | no drop over 2 points |
| Top-3 recall | 95 percent | no drop over 2 points |
| Consistency | 98 percent | no drop |
| WER (voice) | 15 percent or lower on parent-style utterances | no rise over 2 points |

## 5. Running

```
pnpm eval --suite llm --locale nl-BE --provider self-hosted
pnpm eval --suite retrieval --locale nl-BE
pnpm eval --suite stt --locale nl-BE
pnpm eval --all --report evals/reports/<date>.md
```

Today only the retrieval suite runs (S-09); the other suites print a not-implemented message until S-31. `pnpm eval --suite retrieval [--locale nl-BE] [--embedder fake|self-hosted] [--report <file.json>]` runs the 30-case seed set in `evals/retrieval/nl-BE/cases.jsonl` on the set the `test` profile enables, imported in memory. It uses a deterministic fake embedder by default, so its numbers say nothing about a real model. `--embedder self-hosted` uses the embeddings server from `PICTO_EMBEDDINGS_BASE_URL` and `PICTO_EMBEDDINGS_MODEL` (for the dev stack: `tsx infra/scripts/stack-env.ts pnpm eval --suite retrieval --embedder self-hosted`). It reports top-1 and top-3 hit rate, the share under the confidence threshold and the share resolved right or wrong, with no pass or fail (open question S09-4).

CI runs evals on a self-hosted GPU runner or against an EU API endpoint; the runner choice follows the GPU host pick. Reports are committed as artefacts, without user data. User routines enter eval sets only with opt-in and after anonymisation (PRV-06).
