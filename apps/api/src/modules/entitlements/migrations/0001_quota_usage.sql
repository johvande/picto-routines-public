-- Usage counts for the per-account quotas (MON-03, S11-1, SEC-4): one row per account, kind
-- and fixed window, and one total row per kind and window across all accounts, so a daily
-- total cap holds even with many accounts. Counts only: no routine content, no text.
-- Rows go with the account (ON DELETE CASCADE); old windows are deleted by the store.
-- Owned by the entitlements module; no other module reads these tables (BE-03).
-- DM-01: account-owned rows carry a nullable workspace_id (no workspaces table yet).

CREATE TABLE quota_usage (
  account_id   text NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  kind         text NOT NULL CONSTRAINT quota_usage_kind_known CHECK (kind IN ('llm', 'stt')),
  window_start timestamptz NOT NULL,
  used         integer NOT NULL CONSTRAINT quota_usage_used_positive CHECK (used >= 0),
  PRIMARY KEY (account_id, kind, window_start)
);

CREATE INDEX quota_usage_window_idx ON quota_usage (window_start);

CREATE TABLE quota_totals (
  kind         text NOT NULL CONSTRAINT quota_totals_kind_known CHECK (kind IN ('llm', 'stt')),
  window_start timestamptz NOT NULL,
  used         integer NOT NULL CONSTRAINT quota_totals_used_positive CHECK (used >= 0),
  PRIMARY KEY (kind, window_start)
);
