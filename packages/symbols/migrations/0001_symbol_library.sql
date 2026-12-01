-- Symbol library tables (S-05, PIC-02, PIC-03, BE-04). Owned by the symbols module;
-- no other module reads them (BE-03). Layout per docs/symbol-set-spec.md section 2.
-- Unqualified names: the runner decides the schema through search_path.

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE concepts (
  concept_id  text PRIMARY KEY
              CHECK (concept_id ~ '^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$'),
  category    text NOT NULL CHECK (concept_id LIKE category || '.%'),
  part_of_day text[] NOT NULL DEFAULT '{}'
              CHECK (part_of_day <@ ARRAY['morning', 'midday', 'afternoon', 'evening', 'night', 'any']),
  deprecated  boolean NOT NULL DEFAULT false,
  replaced_by text REFERENCES concepts (concept_id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE concept_labels (
  concept_id    text NOT NULL REFERENCES concepts (concept_id) ON DELETE CASCADE,
  locale        text NOT NULL,
  label         text NOT NULL CHECK (label <> ''),
  synonyms      text[] NOT NULL DEFAULT '{}',
  review_status text NOT NULL DEFAULT 'draft' CHECK (review_status IN ('draft', 'reviewed')),
  PRIMARY KEY (concept_id, locale)
);

CREATE INDEX concept_labels_locale_idx ON concept_labels (locale);

CREATE TABLE symbol_sets (
  set_id                 text NOT NULL CHECK (set_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  set_version            text NOT NULL CHECK (length(set_version) BETWEEN 1 AND 40),
  name                   text NOT NULL,
  licence                text NOT NULL,
  attribution            text NOT NULL CHECK (attribution <> ''),
  source_url             text,
  commercial_use_cleared boolean NOT NULL,
  modification_allowed   boolean,
  imported_at            timestamptz NOT NULL,
  source_checksum        text NOT NULL CHECK (source_checksum ~ '^[0-9a-f]{64}$'),
  symbol_count           integer NOT NULL CHECK (symbol_count >= 0),
  PRIMARY KEY (set_id, set_version)
);

-- record: one symbol.schema.json document, validated on import (validate at the boundary).
CREATE TABLE symbols (
  set_id      text NOT NULL,
  set_version text NOT NULL,
  symbol_id   text NOT NULL CHECK (length(symbol_id) BETWEEN 1 AND 200),
  record      jsonb NOT NULL,
  PRIMARY KEY (set_id, set_version, symbol_id),
  FOREIGN KEY (set_id, set_version) REFERENCES symbol_sets (set_id, set_version) ON DELETE CASCADE
);

CREATE TABLE symbol_concepts (
  set_id      text NOT NULL,
  set_version text NOT NULL,
  symbol_id   text NOT NULL,
  concept_id  text NOT NULL REFERENCES concepts (concept_id),
  method      text NOT NULL CHECK (method IN ('adapter', 'keyword', 'embedding')),
  confidence  real NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  reviewed    boolean NOT NULL DEFAULT false,
  PRIMARY KEY (set_id, set_version, symbol_id, concept_id),
  FOREIGN KEY (set_id, set_version, symbol_id)
    REFERENCES symbols (set_id, set_version, symbol_id) ON DELETE CASCADE
);

CREATE INDEX symbol_concepts_concept_idx ON symbol_concepts (concept_id, set_id, set_version);

-- Filled by the embedding step (S-09, PIC-05). The column has no fixed dimension so a model
-- change needs no table rewrite; dimensions is recorded per row and an ANN index is built
-- per model and dimension in S-09.
CREATE TABLE symbol_embeddings (
  set_id             text NOT NULL,
  set_version        text NOT NULL,
  symbol_id          text NOT NULL,
  locale             text NOT NULL,
  embedding          vector NOT NULL,
  dimensions         integer NOT NULL CHECK (dimensions > 0),
  embedding_model_id text NOT NULL,
  index_version      text NOT NULL,
  PRIMARY KEY (set_id, set_version, symbol_id, locale),
  FOREIGN KEY (set_id, set_version, symbol_id)
    REFERENCES symbols (set_id, set_version, symbol_id) ON DELETE CASCADE,
  CHECK (vector_dims(embedding) = dimensions)
);
