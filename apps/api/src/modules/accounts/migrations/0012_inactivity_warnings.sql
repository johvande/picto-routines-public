-- Inactivity purge (PRV-05, SEC-6): when the warning email before the purge went out. One row
-- per account; a login after `warned_at` makes the warning stale, and the next warning
-- replaces it. Deleted with the account (ON DELETE CASCADE). No other module reads it (BE-03).
-- DM-01: account-owned rows carry a nullable workspace_id (no workspaces table yet).

CREATE TABLE account_inactivity_warnings (
  account_id   text NOT NULL PRIMARY KEY REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  warned_at    timestamptz NOT NULL
);
