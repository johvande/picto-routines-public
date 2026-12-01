// Generated from packages/schema/routine.schema.json by src/codegen.ts. Do not edit by hand.
// Regenerate with: pnpm --filter @picto/schema generate

export type Uuid = string;
/**
 * Free Unicode text, NFC normalised by the API before storage (I18N-06). Script-agnostic: Latin, Greek and Cyrillic must all pass (I18N-03).
 */
export type Label = string;
/**
 * BCP 47 tag, for example nl-BE, fr-BE, el-GR. Kept open on purpose so Greek, Bulgarian and future accession languages validate. Whether a locale is switched on for users lives in config/locales.json (I18N-01), outside this schema.
 */
export type Locale = string;
export type PartOfDay = 'morning' | 'midday' | 'afternoon' | 'evening' | 'night' | 'any';
/**
 * Stable, language-neutral concept key from the concept layer (PIC-03), for example hygiene.brush-teeth. Concept IDs never change when a symbol set is swapped or a language is added.
 */
export type ConceptId = string;
/**
 * What gets printed for a step. Symbol IDs belong to one symbol set version and are swappable; the concept ID on the step is the stable key (PIC-02, PIC-03).
 */
export type SymbolRef =
  | {
      kind: 'set';
      /**
       * Symbol set adapter ID, for example sclera or mulberry.
       */
      setId: string;
      /**
       * Version of the imported asset bundle (PIC-02).
       */
      setVersion: string;
      /**
       * Symbol ID inside that set version.
       */
      symbolId: string;
    }
  | {
      kind: 'photo';
      /**
       * Parent-uploaded photo in the private bucket (BE-05).
       */
      photoId: string;
    }
  | {
      kind: 'unresolved';
    };
/**
 * Local wall-clock time, 24h, HH:MM. Display format follows the locale.
 */
export type Time = string;
export type Paper =
  | {
      size: 'A4' | 'Letter' | 'A5';
      orientation: 'portrait' | 'landscape';
    }
  | {
      size: 'custom';
      widthMm: number;
      heightMm: number;
      orientation?: 'portrait' | 'landscape';
    };

/**
 * One visual routine for one child. The same document is the LLM output contract (after retrieval fills in symbols), the stored record (PostgreSQL JSONB) and the renderer input. Decisions: DM-02, PIC-03, LLM-01, LLM-04, PDF-02, PDF-05, I18N-01, I18N-03, DM-04.
 */
export interface RoutineDocument {
  /**
   * Semantic version of this schema. Bump the major version on breaking changes and add a migration in packages/schema/migrations.
   */
  schemaVersion: '1.1.0';
  id: Uuid;
  /**
   * Reference to the child profile. The routine never carries child identity data itself (DM-04).
   */
  childId: string;
  /**
   * Nullable so households, therapists and schools can be added later without a migration (DM-01).
   */
  workspaceId?: Uuid | null;
  title: Label;
  locale: Locale;
  partOfDay?: PartOfDay;
  /**
   * @minItems 1
   * @maxItems 40
   */
  steps: [Step, ...Step[]];
  layout: Layout;
  provenance?: Provenance;
  createdAt?: string;
  updatedAt?: string;
}
export interface Step {
  /**
   * Stable step ID inside the routine, used by edit patches.
   */
  id: string;
  conceptId: ConceptId;
  /**
   * True when conceptId is the model's concept hint, the key child memory is read under (S23b-0, ADR-0084). Only then is a swap to a picture of another concept remembered. Absent (all documents before 1.1.0) means false.
   */
  conceptFromHint?: boolean;
  label: Label;
  symbol: SymbolRef;
  match?: Match;
  time?: Time;
  durationMinutes?: number;
  /**
   * Parent note. Never printed unless layout.options.printNotes is true. Must never hold diagnosis or health details (DM-04); the UI says so.
   */
  notes?: string;
  /**
   * Overrides layout.options.doneBox for this step.
   */
  doneBox?: boolean;
  /**
   * Print an extra copy of this card to place where the activity happens (brief section 8).
   */
  locationCopy?: boolean;
}
/**
 * How the symbol was found (PIC-04). Kept for evals and for per-child memory.
 */
export interface Match {
  method: 'child-memory' | 'account-default' | 'hybrid-retrieval' | 'parent-pick' | 'parent-photo';
  confidence: number;
  /**
   * Shortlist shown to the parent when confidence is under the threshold. Exactly 3 when present.
   *
   * @minItems 3
   * @maxItems 3
   */
  candidates?: [
    {
      conceptId: ConceptId;
      symbol: SymbolRef;
      score: number;
    },
    {
      conceptId: ConceptId;
      symbol: SymbolRef;
      score: number;
    },
    {
      conceptId: ConceptId;
      symbol: SymbolRef;
      score: number;
    },
  ];
}
export interface Layout {
  /**
   * Closed enum of MVP templates (PDF-02). The LLM may only suggest one of these (LLM-01).
   */
  template: 'vertical-strip' | 'horizontal-row' | 'cut-out-cards' | 'now-next';
  /**
   * Pinned template version so the same document renders the same PDF (QA-04).
   */
  templateVersion?: string;
  paper: Paper;
  /**
   * Reading direction. Only ltr ships; the field exists so RTL is never hard-blocked (C5, I18N-04).
   */
  direction?: 'ltr' | 'rtl';
  options?: {
    doneBox?: boolean;
    /**
     * Adds a "Klaar" (all done) card after the last step, where the child puts finished cards. Not on now-next.
     */
    doneArea?: boolean;
    /**
     * Adds a last page with tips on how to use the cards (template version 1.2.0 and later). Plain tips, no therapy claims (PRV-07).
     */
    howToPage?: boolean;
    cutLines?: boolean;
    showTimes?: boolean;
    showLabels?: boolean;
    printNotes?: boolean;
    colourMode?: 'colour' | 'bw';
    cardsPerPage?: number;
  };
}
/**
 * Where the routine came from. Prompt ID is stored on every generated routine (LLM-06).
 */
export interface Provenance {
  inputMode: 'text' | 'voice' | 'manual' | 'edit-instruction';
  promptId?: string;
  modelProvider?:
    'self-hosted' | 'openrouter' | 'openai' | 'gemini' | 'anthropic' | 'mistral' | 'xai';
  modelId?: string;
  retrievalIndexVersion?: string;
  /**
   * True only if the parent opted in and a non-EU processor handled this request (PRV-04).
   */
  leftEu?: boolean;
}
