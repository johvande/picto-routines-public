-- Child profiles and routine consents of the accounts module (S-20).
-- DM-04: a child profile holds a nickname and an optional age band only. No name, birth
--   date, photo, school or any health field; the checks below keep other data out even if
--   the application has a bug (fail closed). The privacy lint (pnpm privacy:lint) refuses
--   diagnosis-like column names in every migration.
-- PRV-02: explicit consent before the first routine for a child, stored with the wording
--   version the parent saw and the time.
-- DM-01: account-owned rows carry a nullable workspace_id, so households and teams can be
--   added later without a migration of the existing rows. There is no workspaces table yet,
--   so the column has no foreign key.
-- No other module reads these tables (BE-03); routines reach them through the accounts
-- module interface.

CREATE TABLE child_profiles (
  id           uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  nickname     text NOT NULL
    CONSTRAINT child_profiles_nickname_length CHECK (char_length(nickname) BETWEEN 1 AND 40)
    CONSTRAINT child_profiles_nickname_trimmed CHECK (nickname = btrim(nickname))
    CONSTRAINT child_profiles_nickname_nfc CHECK (nickname IS NFC NORMALIZED)
    CONSTRAINT child_profiles_nickname_no_control CHECK (nickname !~ '[[:cntrl:]]')
    -- Line and paragraph separators (U+2028, U+2029), which [[:cntrl:]] does not cover.
    CONSTRAINT child_profiles_nickname_no_separator
    CHECK (strpos(nickname, chr(8232)) = 0 AND strpos(nickname, chr(8233)) = 0),
  age_band     text
    CONSTRAINT child_profiles_age_band_known
    CHECK (age_band IN ('0-2', '3-5', '6-8', '9-11', '12-14', '15-17', '18-plus')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  -- Target of the consent foreign key, so a consent always belongs to the child's parent.
  CONSTRAINT child_profiles_id_account_unique UNIQUE (id, account_id)
);

CREATE INDEX child_profiles_account_id_idx ON child_profiles (account_id);

CREATE TABLE child_consents (
  id              uuid NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  child_id        uuid NOT NULL,
  account_id      text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id    uuid,
  wording_version text NOT NULL
    CONSTRAINT child_consents_wording_version_length
    CHECK (char_length(wording_version) BETWEEN 1 AND 64),
  given_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT child_consents_child_fk FOREIGN KEY (child_id, account_id)
    REFERENCES child_profiles (id, account_id) ON DELETE CASCADE,
  CONSTRAINT child_consents_once_per_wording UNIQUE (child_id, wording_version)
);

CREATE INDEX child_consents_account_id_idx ON child_consents (account_id);
