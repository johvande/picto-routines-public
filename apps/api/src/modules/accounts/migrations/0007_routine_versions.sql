-- Routine versions (S-23, DM-03, ADR-0049): every routine edit is kept as a version for undo
-- and audit. One row per version: the whole routine document (routine.schema.json) as JSONB
-- (BE-04). Version 1 is the parsed draft; each hand edit appends the next version. The
-- primary key (routine_id, version) lets only one of two concurrent edits on the same version
-- win. The table lives in the accounts module, next to child_profiles, for the same reason as
-- the symbol choices (open question S10-1): the composite foreign key to the child keeps a
-- routine with its own parent's child and deletes it with the child (ON DELETE CASCADE), and
-- export-my-data and account deletion already run here. The routines module reaches it only
-- through the accounts module's routine version store (BE-03).
-- DM-04: the document carries no child identity data (childId is a reference) and no health
-- field; the schema refuses both. DM-01: nullable workspace_id, no workspaces table yet.

CREATE TABLE routine_versions (
  routine_id   uuid NOT NULL,
  version      integer NOT NULL CONSTRAINT routine_versions_version_positive CHECK (version >= 1),
  child_id     uuid NOT NULL,
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  document     jsonb NOT NULL
    -- The document names its own routine and child (fail closed on an application bug).
    CONSTRAINT routine_versions_document_ids CHECK (
      jsonb_typeof(document) = 'object'
      AND document ->> 'id' = routine_id::text
      AND document ->> 'childId' = child_id::text
    ),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (routine_id, version),
  CONSTRAINT routine_versions_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE
);

CREATE INDEX routine_versions_account_id_idx ON routine_versions (account_id);
CREATE INDEX routine_versions_child_id_idx ON routine_versions (child_id);
