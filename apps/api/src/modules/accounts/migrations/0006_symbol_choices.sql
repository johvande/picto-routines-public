-- Symbol memory of the accounts module (S-10, PIC-06, ADR-0029): the symbol a parent picked
-- for a concept, per child, and the account default a parent marked for every child.
-- PIC-04 order: child choice, account default, hybrid retrieval (packages/retrieval).
-- A row is keyed on the concept ID only (ADR-0026, ADR-0029): one choice per child and
-- concept, one default per account and concept. It stores the set ID and the symbol ID it
-- was picked in, never the set version, so a choice survives a new version of the set and a
-- set swap (retrieval looks the concept up again in another set, symbol-set-spec.md section
-- 1). A pick in another set replaces the row (no history). Rows hold IDs only, no free
-- text: the checks below keep labels and other text out even if the application has a bug
-- (fail closed). The concept and set ID patterns are those of routine.schema.json; they are
-- identifiers, not user text, so the ASCII classes are deliberate (COLLATE "C" keeps the
-- ranges byte based). A symbol ID is assigned by its set (not user text): 1 to 200
-- characters without control characters, line or paragraph separators (U+2028, U+2029) or
-- format characters (Unicode category Cf, the list of 0003_child_nickname_checks.sql), as the
-- API refuses them (\p{Cc}, \p{Cf}, \p{Zl}, \p{Zp}). Every such character is written as an
-- eight-digit regex escape (\UXXXXXXXX), so no invisible or bidi character sits in this file.
-- Child choices go with the child profile (ON DELETE CASCADE through the composite key, so a
-- choice always belongs to the child's own parent) and with the account; account defaults go
-- with the account (deleteAccountAuthData, and ON DELETE CASCADE).
-- DM-01: account-owned rows carry a nullable workspace_id (no workspaces table yet, so no
-- foreign key). No other module reads these tables (BE-03); retrieval reaches them through
-- the accounts module's symbol choice store.

CREATE TABLE child_symbol_choices (
  child_id     uuid NOT NULL,
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  concept_id   text NOT NULL
    CONSTRAINT child_symbol_choices_concept_id_format CHECK (
      char_length(concept_id) <= 200
      AND concept_id COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$'
    ),
  set_id       text NOT NULL
    CONSTRAINT child_symbol_choices_set_id_format CHECK (
      char_length(set_id) <= 100 AND set_id COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ),
  symbol_id    text NOT NULL
    CONSTRAINT child_symbol_choices_symbol_id_format CHECK (
      char_length(symbol_id) BETWEEN 1 AND 200
      AND symbol_id !~ '[[:cntrl:]\U00002028\U00002029\U000000AD\U00000600-\U00000605\U0000061C\U000006DD\U0000070F\U00000890\U00000891\U000008E2\U0000180E\U0000200B-\U0000200F\U0000202A-\U0000202E\U00002060-\U00002064\U00002066-\U0000206F\U0000FEFF\U0000FFF9-\U0000FFFB\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
    ),
  chosen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, concept_id),
  CONSTRAINT child_symbol_choices_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE
);

CREATE INDEX child_symbol_choices_account_id_idx ON child_symbol_choices (account_id);

CREATE TABLE account_symbol_defaults (
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  concept_id   text NOT NULL
    CONSTRAINT account_symbol_defaults_concept_id_format CHECK (
      char_length(concept_id) <= 200
      AND concept_id COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$'
    ),
  set_id       text NOT NULL
    CONSTRAINT account_symbol_defaults_set_id_format CHECK (
      char_length(set_id) <= 100 AND set_id COLLATE "C" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ),
  symbol_id    text NOT NULL
    CONSTRAINT account_symbol_defaults_symbol_id_format CHECK (
      char_length(symbol_id) BETWEEN 1 AND 200
      AND symbol_id !~ '[[:cntrl:]\U00002028\U00002029\U000000AD\U00000600-\U00000605\U0000061C\U000006DD\U0000070F\U00000890\U00000891\U000008E2\U0000180E\U0000200B-\U0000200F\U0000202A-\U0000202E\U00002060-\U00002064\U00002066-\U0000206F\U0000FEFF\U0000FFF9-\U0000FFFB\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
    ),
  chosen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, concept_id)
);
