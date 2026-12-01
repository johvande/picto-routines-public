// A parent's own AI key (bring your own key, ADR-0089): one provider per account (Claude,
// Grok or Gemini), the model the parent picked, and the API key, encrypted at rest with
// AES-256-GCM. The encryption key is derived with HKDF from PICTO_AI_KEY_SECRET, a secret of
// its own (H-4): rotating the login secret leaves stored keys readable. Each row records the
// version of the secret that sealed it (key_version), so a later rotation can keep the old
// secret for reading and re-encrypt rows with the new one. The account ID, provider and
// version are bound in as associated data, so a row copied to another account or provider
// does not decrypt. The plain key leaves this file
// only through `reveal`, for one LLM call or one connection test, and is never logged,
// exported or sent to the web app (it sees the last four characters only).
// Rows are deleted with the account (deleteAccountAiKeys, and ON DELETE CASCADE).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import type { SqlClient, SqlPool } from './repository.js';

export const AI_KEYS_TABLE = 'account_ai_keys';

/** Same list as PERSONAL_PROVIDER_IDS in packages/llm (a test keeps them equal). */
export const AI_KEY_PROVIDERS = ['anthropic', 'xai', 'gemini'] as const;
export type AiKeyProvider = (typeof AI_KEY_PROVIDERS)[number];

export const isAiKeyProvider = (value: unknown): value is AiKeyProvider =>
  typeof value === 'string' && (AI_KEY_PROVIDERS as readonly string[]).includes(value);

/** What the settings screen may see: never the key itself. */
export interface AiKeySummary {
  provider: AiKeyProvider;
  model: string;
  /** Last four characters of the key. */
  keyHint: string;
  updatedAt: Date;
}

export interface RevealedAiKey {
  provider: AiKeyProvider;
  model: string;
  key: string;
}

export interface NewAiKey {
  provider: AiKeyProvider;
  model: string;
  key: string;
}

export interface AiKeyStore {
  summary(accountId: string): Promise<AiKeySummary | null>;
  /** The decrypted key, for one call. Null without a key or when it cannot be decrypted. */
  reveal(accountId: string): Promise<RevealedAiKey | null>;
  /** Stores the key, replacing any earlier key of the account (any provider). */
  save(accountId: string, key: NewAiKey): Promise<AiKeySummary>;
  /** Changes only the model of the stored key. False when the account has no key. */
  setModel(accountId: string, model: string): Promise<AiKeySummary | null>;
  /** Deletes the key. True when there was one. */
  remove(accountId: string): Promise<boolean>;
}

/** For export-my-data: which provider and model, never the key. */
export interface AiKeyExport {
  provider: AiKeyProvider;
  model: string;
  keyHint: string;
  updatedAt: string;
}

// Encryption ---------------------------------------------------------------------------

const HKDF_SALT = 'picto-routines';
const hkdfInfo = (version: number) => `picto-routines account-ai-keys v${version}`;

/** Version of PICTO_AI_KEY_SECRET; raise it when the secret is rotated. */
export const CURRENT_AI_KEY_VERSION = 1;

/**
 * The secrets that seal and open AI keys, by version. New rows use `current`; older versions
 * stay listed only to read rows not yet re-encrypted after a rotation.
 */
export interface AiKeyRing {
  current: number;
  secrets: Readonly<Record<number, string>>;
}

/** One secret at the current version: what the API config gives today. */
export const singleAiKeyRing = (secret: string): AiKeyRing => ({
  current: CURRENT_AI_KEY_VERSION,
  secrets: { [CURRENT_AI_KEY_VERSION]: secret },
});

interface Sealed {
  /** Version of the secret that sealed this row. */
  version: number;
  iv: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
}

export interface AiKeyCipher {
  seal(accountId: string, provider: AiKeyProvider, key: string): Sealed;
  /**
   * Null when the data does not decrypt (wrong secret, unknown version, tampering, moved
   * row).
   */
  open(accountId: string, provider: AiKeyProvider, sealed: Sealed): string | null;
}

export function aiKeyCipher(ring: AiKeyRing | string): AiKeyCipher {
  const { current, secrets } = typeof ring === 'string' ? singleAiKeyRing(ring) : ring;
  const keys = new Map<number, Buffer>();
  for (const [version, secret] of Object.entries(secrets)) {
    const v = Number(version);
    keys.set(v, Buffer.from(hkdfSync('sha256', secret, HKDF_SALT, hkdfInfo(v), 32)));
  }
  const currentKey = keys.get(current);
  if (currentKey === undefined) throw new Error('AI key ring: no secret for the current version');
  const aad = (accountId: string, provider: string, version: number) =>
    Buffer.from(JSON.stringify([accountId, provider, version]), 'utf8');
  return {
    seal(accountId, provider, plain) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', currentKey, iv);
      cipher.setAAD(aad(accountId, provider, current));
      const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return { version: current, iv, ciphertext, tag: cipher.getAuthTag() };
    },
    open(accountId, provider, sealed) {
      const key = keys.get(sealed.version);
      if (key === undefined) return null;
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, sealed.iv);
        decipher.setAAD(aad(accountId, provider, sealed.version));
        decipher.setAuthTag(sealed.tag);
        return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString(
          'utf8',
        );
      } catch {
        return null;
      }
    },
  };
}

// Rows -----------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const T = AI_KEYS_TABLE;

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

const buf = (value: unknown): Buffer =>
  Buffer.isBuffer(value)
    ? value
    : value instanceof Uint8Array
      ? Buffer.from(value)
      : Buffer.alloc(0);

function summaryOf(row: Row | undefined): AiKeySummary | null {
  if (!row) return null;
  const provider = row['provider'];
  if (!isAiKeyProvider(provider)) return null;
  return {
    provider,
    model: String(row['model']),
    keyHint: String(row['key_hint']),
    updatedAt: toDate(row['updated_at']),
  };
}

function revealOf(cipher: AiKeyCipher, accountId: string, row: Row | undefined) {
  const summary = summaryOf(row);
  if (!summary || !row) return null;
  const key = cipher.open(accountId, summary.provider, {
    version: Number(row['key_version']),
    iv: buf(row['iv']),
    ciphertext: buf(row['ciphertext']),
    tag: buf(row['tag']),
  });
  return key === null ? null : { provider: summary.provider, model: summary.model, key };
}

const hintOf = (key: string) => key.slice(-4);

function memoryStore(db: MemoryAccountsDatabase, cipher: AiKeyCipher): AiKeyStore {
  const table = (): Row[] => (db[T] ??= []);
  const find = (accountId: string) => table().find((r) => r['account_id'] === accountId);
  return {
    summary: (accountId) => Promise.resolve(summaryOf(find(accountId))),
    reveal: (accountId) => Promise.resolve(revealOf(cipher, accountId, find(accountId))),
    save(accountId, next) {
      const sealed = cipher.seal(accountId, next.provider, next.key);
      const rows = table().filter((r) => r['account_id'] !== accountId);
      const row: Row = {
        account_id: accountId,
        provider: next.provider,
        model: next.model,
        key_hint: hintOf(next.key),
        key_version: sealed.version,
        iv: sealed.iv,
        ciphertext: sealed.ciphertext,
        tag: sealed.tag,
        updated_at: new Date(),
      };
      db[T] = [...rows, row];
      return Promise.resolve(summaryOf(row) as AiKeySummary);
    },
    setModel(accountId, model) {
      const row = find(accountId);
      if (!row) return Promise.resolve(null);
      row['model'] = model;
      row['updated_at'] = new Date();
      return Promise.resolve(summaryOf(row));
    },
    remove(accountId) {
      const before = table().length;
      db[T] = table().filter((r) => r['account_id'] !== accountId);
      return Promise.resolve(table().length < before);
    },
  };
}

const COLUMNS = 'provider, model, key_hint, key_version, iv, ciphertext, tag, updated_at';

function postgresStore(pool: SqlPool, cipher: AiKeyCipher): AiKeyStore {
  const query: SqlClient['query'] = async (text, values) => {
    const client = await pool.connect();
    try {
      return await client.query(text, values);
    } finally {
      client.release();
    }
  };
  const db = { query };
  const row = async (accountId: string) =>
    (await db.query(`SELECT ${COLUMNS} FROM ${T} WHERE account_id = $1`, [accountId])).rows[0];
  return {
    summary: async (accountId) => summaryOf(await row(accountId)),
    reveal: async (accountId) => revealOf(cipher, accountId, await row(accountId)),
    async save(accountId, next) {
      const sealed = cipher.seal(accountId, next.provider, next.key);
      const { rows } = await db.query(
        `INSERT INTO ${T} (account_id, provider, model, key_hint, key_version, iv, ciphertext, tag)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (account_id) DO UPDATE SET provider = EXCLUDED.provider,
           model = EXCLUDED.model, key_hint = EXCLUDED.key_hint,
           key_version = EXCLUDED.key_version, iv = EXCLUDED.iv,
           ciphertext = EXCLUDED.ciphertext, tag = EXCLUDED.tag, updated_at = now()
         RETURNING ${COLUMNS}`,
        [
          accountId,
          next.provider,
          next.model,
          hintOf(next.key),
          sealed.version,
          sealed.iv,
          sealed.ciphertext,
          sealed.tag,
        ],
      );
      return summaryOf(rows[0]) as AiKeySummary;
    },
    async setModel(accountId, model) {
      const { rows } = await db.query(
        `UPDATE ${T} SET model = $2, updated_at = now() WHERE account_id = $1 RETURNING ${COLUMNS}`,
        [accountId, model],
      );
      return summaryOf(rows[0]);
    },
    async remove(accountId) {
      const { rowCount } = await db.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId]);
      return (rowCount ?? 0) > 0;
    },
  };
}

/**
 * The AI key store on the accounts module's database. `secret` is PICTO_AI_KEY_SECRET (or a
 * ring of versions after a rotation).
 */
export function aiKeyStore(database: AccountsStore, secret: AiKeyRing | string): AiKeyStore {
  const cipher = aiKeyCipher(secret);
  if (database.kind === 'memory') return memoryStore(database.db, cipher);
  return postgresStore(database.pool as SqlPool, cipher);
}

/** Deletes the account's AI key on the caller's transaction (account deletion, S-33). */
export async function deleteAccountAiKeys(client: SqlClient, accountId: string): Promise<number> {
  return (await client.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId])).rowCount ?? 0;
}

/** Export-my-data rows: provider, model and key hint, never the key. */
export const exportAiKey = (summary: AiKeySummary | null): AiKeyExport[] =>
  summary
    ? [
        {
          provider: summary.provider,
          model: summary.model,
          keyHint: summary.keyHint,
          updatedAt: summary.updatedAt.toISOString(),
        },
      ]
    : [];
