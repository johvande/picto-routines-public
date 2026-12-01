-- A parent's own AI key (bring your own key, ADR-0089): one row per account with the
-- provider ('anthropic' for Claude, 'xai' for Grok, 'gemini'), the model the parent picked,
-- the last four characters of the key for the settings screen, and the key itself encrypted
-- with AES-256-GCM (iv, ciphertext, tag). The encryption key is derived from
-- PICTO_AI_KEY_SECRET (not the login secret, H-4) and never stored here; key_version names
-- the version of that secret, so a rotation can re-encrypt old rows. The row is deleted with the account
-- (deleteAccountAiKeys, and ON DELETE CASCADE) or when the parent removes the key.
-- DM-01: account-owned rows carry a nullable workspace_id. No other module reads this table
-- (BE-03); the LLM router reaches it through the accounts module's reader.

CREATE TABLE account_ai_keys (
  account_id   text NOT NULL PRIMARY KEY REFERENCES auth_user (id) ON DELETE CASCADE,
  workspace_id uuid,
  provider     text NOT NULL
    CONSTRAINT account_ai_keys_provider_known CHECK (provider IN ('anthropic', 'xai', 'gemini')),
  -- A model ID, never free text.
  model        text NOT NULL
    CONSTRAINT account_ai_keys_model_format CHECK (model ~ '^[A-Za-z0-9._:/@+-]{1,120}$'),
  key_hint     text NOT NULL CONSTRAINT account_ai_keys_key_hint_length CHECK (length(key_hint) <= 4),
  key_version  smallint NOT NULL DEFAULT 1
    CONSTRAINT account_ai_keys_key_version_range CHECK (key_version BETWEEN 1 AND 255),
  iv           bytea NOT NULL CONSTRAINT account_ai_keys_iv_length CHECK (length(iv) = 12),
  ciphertext   bytea NOT NULL CONSTRAINT account_ai_keys_ciphertext_length
    CHECK (length(ciphertext) BETWEEN 1 AND 1024),
  tag          bytea NOT NULL CONSTRAINT account_ai_keys_tag_length CHECK (length(tag) = 16),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
