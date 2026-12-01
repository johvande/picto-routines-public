-- Embedding index builds (S-09, PIC-05, BE-04). One build per set version and locale
-- records the embedding model ID, the index version and the vector dimension. Every row of
-- symbol_embeddings must belong to the current build of its set version and locale
-- (same model ID, index version and dimension), so vectors of two models never mix and a
-- model change means a rebuild. Deleting a build deletes its vectors.
-- Unqualified names: the runner decides the schema through search_path.

CREATE TABLE symbol_embedding_builds (
  set_id             text NOT NULL,
  set_version        text NOT NULL,
  locale             text NOT NULL CHECK (locale <> ''),
  embedding_model_id text NOT NULL CHECK (embedding_model_id <> ''),
  index_version      text NOT NULL CHECK (index_version <> ''),
  dimensions         integer NOT NULL CHECK (dimensions > 0),
  symbol_count       integer NOT NULL CHECK (symbol_count >= 0),
  built_at           timestamptz NOT NULL,
  PRIMARY KEY (set_id, set_version, locale),
  UNIQUE (set_id, set_version, locale, embedding_model_id, index_version, dimensions),
  FOREIGN KEY (set_id, set_version) REFERENCES symbol_sets (set_id, set_version) ON DELETE CASCADE
);

ALTER TABLE symbol_embeddings
  ADD CONSTRAINT symbol_embeddings_build_fkey
  FOREIGN KEY (set_id, set_version, locale, embedding_model_id, index_version, dimensions)
  REFERENCES symbol_embedding_builds (set_id, set_version, locale, embedding_model_id, index_version, dimensions)
  ON DELETE CASCADE;

CREATE INDEX symbol_embeddings_build_idx
  ON symbol_embeddings (set_id, set_version, locale, embedding_model_id, index_version);
