-- Privacy opt-ins of a parent account (S-21): (a) 'non-eu-providers', data may go to LLM
-- providers outside the EU (PRV-04), (b) 'model-improvement', data may help improve the app
-- (PRV-06). Both are off until the parent turns them on, and both are revocable.
-- Each row is a consent record: granted or revoked, the wording version and the language
-- of the wording the parent saw, and the time. Rows are append-only (the trigger below
-- refuses updates); the current state is the latest row per account and opt-in, ordered by
-- id, since rows written in one transaction share their time. Rows are deleted only with
-- the account (deleteAccountAuthData, and ON DELETE CASCADE).
-- DM-01: account-owned rows carry a nullable workspace_id (no workspaces table yet, so no
-- foreign key). No other module reads this table (BE-03); the LLM router reaches it through
-- the accounts module's opt-in reader.

CREATE TABLE account_opt_ins (
  id              bigint NOT NULL PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  account_id      text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id    uuid,
  opt_in          text NOT NULL
    CONSTRAINT account_opt_ins_opt_in_known
    CHECK (opt_in IN ('non-eu-providers', 'model-improvement')),
  granted         boolean NOT NULL,
  -- An identifier the web app sends back, never free text: printable ASCII, no spaces.
  wording_version text NOT NULL
    CONSTRAINT account_opt_ins_wording_version_format
    CHECK (wording_version ~ '^[!-~]{1,64}$'),
  locale          text NOT NULL
    CONSTRAINT account_opt_ins_locale_known CHECK (locale IN ('nl', 'en')),
  recorded_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX account_opt_ins_account_idx ON account_opt_ins (account_id, opt_in, id);

CREATE FUNCTION account_opt_ins_refuse_update() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'account_opt_ins is append-only';
END;
$$;

CREATE TRIGGER account_opt_ins_append_only
  BEFORE UPDATE ON account_opt_ins
  FOR EACH ROW EXECUTE FUNCTION account_opt_ins_refuse_update();
