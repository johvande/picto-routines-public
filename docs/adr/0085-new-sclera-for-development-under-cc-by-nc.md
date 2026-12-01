# ADR-0085: Sclera pictograms for the development version under CC BY-NC 2.0 BE

- Status: Accepted
- Date: 2026-11-02
- Deciders: Johan, 2 Nov 2026 evening CET (Sclera for the version in development, and build it now)
- Register ID: new
- Related register items: PIC-01, PIC-07, PIC-08, PIC-10, PDF-03, OPS-05
- MVP-blocking: No

## Context

Question: may the development version use the Sclera pictograms before anyone can sign a commercial agreement?

- Sclera is the planned launch set (PIC-01, ADR-0024). Sclera vzw is dissolved (KBO 0807469273, liquidation closed 5 Jun 2026), so nobody can sign the commercial agreement PIC-08 needs. Backlog story S-06 was blocked on that.
- The Sclera pictograms are published under Creative Commons BY-NC 2.0 BE (https://www.sclera.be/nl/picto/copyright). The licence allows free non-commercial use with attribution; Sclera asks that www.sclera.be is named as the source. Commercial use needs a signed agreement.
- The placeholder set (ADR-0082) is fine for tests, but parents and testers cannot judge routines with coloured shapes.

## Decision

1. The development profile (`config/symbol-sets.json`, `development`) uses the Sclera Dutch set, imported by the S-06 adapter from a bundle downloaded by a human from https://www.sclera.be/nl/picto/downloads (no runtime fetching, PIC-02). The image files are not committed to the repo.
2. Every Sclera record carries `CC-BY-NC-2.0-BE`, the attribution "Pictogrammen: Sclera vzw, www.sclera.be", `commercialUseCleared: false` and `modificationAllowed: false`. Every PDF page prints the footer and the credits page lists the set (PIC-07, PDF-03).
3. No release. Staging and production enable no Sclera set, and the licence gate (S-07) refuses any release profile with an uncleared set. A public, paid or commercial launch needs another set (for example the own set) or a signed agreement with a rights holder.
4. Assets are not recoloured, inverted or cropped (CLAUDE.md section 10). Black-and-white printing uses the asset as is (`colour: bw`).
5. The `test` profile stays on the placeholder set 1.0.0, so CI needs no Sclera bundle. The placeholder set stays available.
6. The concept mapping (`packages/symbols/adapters/sclera/concept-map.json`, 163 of 174 concepts) was picked by an agent from file names and waits for a human review (open questions S06-1). Every mapping imports with `mappingReviewed: false`.

## Consequences

- Development and demos show the pictures Flemish parents know.
- CLAUDE.md C4 still says the Sclera import stays blocked; Johan updates that wording (open questions section 40).
- Every development database needs `pnpm symbols:import --set sclera --version nl-2026-11-02 --source <bundle dir>` and `pnpm symbols:index` once; without that, steps come back without a picture.
- Existing dev routines and child-memory rows point at the placeholder set (open questions S06-6, S23b-1).
- Reverting is a configuration change back to `fixture` 1.0.0.
- Amends ADR-0082: its decision 4 ("the own set arrives in S-06") and its follow-up "S-06 is rewritten ... to the own set" no longer hold. S-06 is the Sclera adapter for development; the own set needs its own story and ADR. The fixture set stays for tests and CI, as ADR-0082 says.
