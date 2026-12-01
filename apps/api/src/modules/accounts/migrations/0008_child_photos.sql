-- Parent photos used as a step's picture (S-26, PIC-09, BE-05). The image bytes live in the
-- private bucket under `photos/<id>` (a random UUID, no account or child ID in the key); this
-- table holds what the API needs to serve and print them: the child they belong to, the
-- media type, the size, and the object version a versioned bucket reported, so a delete
-- removes exactly that version. No file name, caption, place or other text is stored: the
-- checks below keep it that way even if the application has a bug (fail closed).
-- Rows go with the child profile (ON DELETE CASCADE through the composite key, so a photo
-- always belongs to the child's own parent) and with the account. The bucket objects are
-- deleted by the API before the rows (photo-routes.ts, deleteAccount), never by the database.
-- DM-04: a photo is the parent's own picture for a card; nothing about the child is derived
-- from it. DM-01: nullable workspace_id, no workspaces table yet. No other module reads this
-- table (BE-03); the routines module reaches it through the accounts module's photo port.

CREATE TABLE child_photos (
  id             uuid PRIMARY KEY,
  child_id       uuid NOT NULL,
  account_id     text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id   uuid,
  content_type   text NOT NULL
    CONSTRAINT child_photos_content_type CHECK (content_type IN ('image/png', 'image/jpeg')),
  width_px       integer NOT NULL CONSTRAINT child_photos_width CHECK (width_px BETWEEN 16 AND 4096),
  height_px      integer NOT NULL CONSTRAINT child_photos_height CHECK (height_px BETWEEN 16 AND 4096),
  byte_size      integer NOT NULL
    CONSTRAINT child_photos_byte_size CHECK (byte_size BETWEEN 1 AND 5242880),
  -- S3 version IDs are opaque ASCII tokens; at most 1024 characters, no spaces or controls.
  object_version text
    CONSTRAINT child_photos_object_version CHECK (
      object_version IS NULL
      OR (char_length(object_version) <= 1024 AND object_version COLLATE "C" ~ '^[!-~]+$')
    ),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT child_photos_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE
);

CREATE INDEX child_photos_account_id_idx ON child_photos (account_id);
CREATE INDEX child_photos_child_id_idx ON child_photos (child_id, created_at);
