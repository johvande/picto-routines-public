-- Named snapshots of routines (S-29, DM-03, ADR-0049): the parent names a routine version,
-- such as "schooldagen" or "vakantie". One name per version, and a name only once per
-- routine. The name is parent text, like a label: never in logs or errors (ANL-01), in
-- export-my-data with its version, and deleted with the version, the routine, the child and
-- the account (PRV-05). Versions stay append-only: a name is a row here, not a change to the
-- stored version. The rows go with the version (a deleted routine deletes its versions) and
-- with the child profile through the composite key, so a name always belongs to the child's
-- own parent. Owned by the accounts module next to routine_versions (open question S10-1);
-- the routines module reaches it through the routine version store (BE-03).
-- DM-04: nothing about the child is stored. DM-01: nullable workspace_id, no workspaces table.

CREATE TABLE routine_snapshots (
  routine_id   uuid NOT NULL,
  version      integer NOT NULL,
  child_id     uuid NOT NULL,
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  -- SNAPSHOT_NAME_MAX_LENGTH in the routines module (code points, like a label).
  name         text NOT NULL
    CONSTRAINT routine_snapshots_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (routine_id, version),
  CONSTRAINT routine_snapshots_name_unique UNIQUE (routine_id, name),
  CONSTRAINT routine_snapshots_version_fk FOREIGN KEY (routine_id, version)
    REFERENCES routine_versions (routine_id, version) ON DELETE CASCADE,
  CONSTRAINT routine_snapshots_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE
);

CREATE INDEX routine_snapshots_account_id_idx ON routine_snapshots (account_id);
CREATE INDEX routine_snapshots_child_id_idx ON routine_snapshots (child_id);
