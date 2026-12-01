-- Stored PDFs of routines (S-25, OFF-01, BE-05). The PDF bytes live in the private bucket
-- under `pdfs/<id>` (a random UUID, no account, child or routine ID in the key); this table
-- holds what the API needs to serve and delete them: the child they belong to, the routine
-- and the routine version they print, the page count, the size, and the object version a
-- versioned bucket reported, so a delete removes exactly that version. One PDF per routine
-- version: the renderer is deterministic (PDF-01), so an export of a version that already has
-- a PDF reuses it. No title, label, file name or other routine text is stored here; the
-- routine itself is in routine_versions.
-- Rows go with the child profile (ON DELETE CASCADE through the composite key, so a PDF
-- always belongs to the child's own parent) and with the account. The bucket objects are
-- deleted by the API before the rows (child deletion, deleteAccount), never by the database.
-- DM-04: nothing about the child is stored. DM-01: nullable workspace_id, no workspaces table
-- yet. No other module reads this table (BE-03); the routines module reaches it through the
-- accounts module's PDF service port.

CREATE TABLE routine_pdfs (
  id              uuid PRIMARY KEY,
  child_id        uuid NOT NULL,
  account_id      text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id    uuid,
  routine_id      uuid NOT NULL,
  routine_version integer NOT NULL
    CONSTRAINT routine_pdfs_routine_version CHECK (routine_version >= 1),
  page_count      integer NOT NULL
    CONSTRAINT routine_pdfs_page_count CHECK (page_count BETWEEN 1 AND 500),
  -- PDF_MAX_BYTES in pdf-service.ts (20 MiB).
  byte_size       integer NOT NULL
    CONSTRAINT routine_pdfs_byte_size CHECK (byte_size BETWEEN 1 AND 20971520),
  -- S3 version IDs are opaque ASCII tokens; at most 1024 characters, no spaces or controls.
  object_version  text
    CONSTRAINT routine_pdfs_object_version CHECK (
      object_version IS NULL
      OR (char_length(object_version) <= 1024 AND object_version COLLATE "C" ~ '^[!-~]+$')
    ),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT routine_pdfs_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE,
  CONSTRAINT routine_pdfs_one_per_version UNIQUE (account_id, child_id, routine_id, routine_version)
);

CREATE INDEX routine_pdfs_child_id_idx ON routine_pdfs (child_id, created_at);
