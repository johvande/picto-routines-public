// Child profiles and routine consents (S-20). DM-04: a child profile holds a nickname and an
// optional age band only. PRV-02: explicit consent, stored with the wording version and the
// time, before the first routine for a child. Rows belong to one parent account and are
// reached only for the logged-in parent (AuthService); another parent's child is "not found".
// Two stores, like the login data: PostgreSQL and the in-memory store of tests.
import { randomUUID } from 'node:crypto';
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import type { SqlClient } from './repository.js';
import type { PhotoExport } from './photos.js';
import type { PdfExport } from './routine-pdfs.js';
import type { RoutineExport } from './routine-versions.js';
import type { SymbolChoiceExport } from './symbol-choices.js';

/** Optional age band of a child (DM-04). Same list as the database check. */
export const AGE_BANDS = ['0-2', '3-5', '6-8', '9-11', '12-14', '15-17', '18-plus'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

/** In code points, like the database check (char_length). */
export const NICKNAME_MAX_LENGTH = 40;

/**
 * Version of the consent wording the web app shows (packages/i18n `children.consent.*`).
 * A consent counts only for this version; new wording needs a new version, and parents
 * then consent again. Placeholder wording until the legal review (open question S20-1).
 */
export const CHILD_CONSENT_WORDING_VERSION = 'child-consent-draft-1';

/** Languages the consent wording exists in; a consent records the one the parent saw. */
export const CONSENT_LOCALES = ['nl', 'en'] as const;
export type ConsentLocale = (typeof CONSENT_LOCALES)[number];

export const isConsentLocale = (value: unknown): value is ConsentLocale =>
  typeof value === 'string' && (CONSENT_LOCALES as readonly string[]).includes(value);

export const CHILD_TABLES = {
  profile: 'child_profiles',
  consent: 'child_consents',
  /** Symbol memory per child (S-10), owned by symbol-choices.ts; deleted with the child. */
  symbolChoice: 'child_symbol_choices',
  /** Routine versions (S-23), owned by routine-versions.ts; deleted with the child. */
  routineVersion: 'routine_versions',
  /** Named snapshots (S-29), owned by routine-versions.ts; deleted with the version and child. */
  routineSnapshot: 'routine_snapshots',
  /** Parent photos (S-26), owned by photos.ts; rows deleted with the child, files first. */
  photo: 'child_photos',
  /** Stored PDFs (S-25), owned by routine-pdfs.ts; rows deleted with the child, files first. */
  pdf: 'routine_pdfs',
} as const;

export interface ChildProfile {
  id: string;
  nickname: string;
  ageBand: AgeBand | null;
  createdAt: Date;
  /** Consent to the current wording (CHILD_CONSENT_WORDING_VERSION) is stored. */
  consentGiven: boolean;
}

export interface NewChildProfile {
  nickname: string;
  ageBand: AgeBand | null;
}

export interface ChildConsent {
  wordingVersion: string;
  /** Language of the wording the parent saw. */
  locale: ConsentLocale;
  givenAt: Date;
}

/** One child in export-my-data: no internal IDs. */
export interface ChildExport {
  nickname: string;
  ageBand: AgeBand | null;
  createdAt: string;
  consents: { wordingVersion: string; locale: ConsentLocale; givenAt: string }[];
  /** Symbols the parent picked for this child (S-10). */
  symbolChoices: SymbolChoiceExport[];
  /** The child's routines with every version (S-23). */
  routines: RoutineExport[];
  /** The child's photos (S-26); the files themselves come from exportAccountPhotoFiles. */
  photos: PhotoExport[];
  /** The child's stored PDFs (S-25); the files themselves come from the PDF service. */
  pdfs: PdfExport[];
}

export interface ChildProfileStore {
  /** The parent's children, oldest first. */
  list(accountId: string): Promise<ChildProfile[]>;
  create(accountId: string, child: NewChildProfile): Promise<ChildProfile>;
  /** Null for an unknown ID or a child of another parent. */
  get(accountId: string, childId: string): Promise<ChildProfile | null>;
  /** Deletes the child and its consents. False for an unknown ID or another parent's child. */
  remove(accountId: string, childId: string): Promise<boolean>;
  /**
   * Stores the consent once per wording version, with the language of the wording shown;
   * giving it again keeps the first record (time and language).
   * Null for an unknown ID or another parent's child.
   */
  recordConsent(
    accountId: string,
    childId: string,
    wordingVersion: string,
    locale: ConsentLocale,
  ): Promise<ChildConsent | null>;
}

export class ChildNotFoundError extends Error {
  override name = 'ChildNotFoundError';
  readonly statusCode = 404;
  readonly code = 'child-not-found';
  constructor() {
    super('child-not-found');
  }
}

export class ConsentRequiredError extends Error {
  override name = 'ConsentRequiredError';
  readonly statusCode = 403;
  readonly code = 'consent-required';
  constructor() {
    super('consent-required');
  }
}

// Control characters, line or paragraph separators, and format characters (\p{Cf}: bidi
// overrides, embeddings and isolates, zero-width characters), which can reorder or hide text
// around the nickname. The database checks also refuse these (0003_child_nickname_checks),
// so the API answers 400 before a check would.
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** NFC, trimmed, 1 to 40 code points, no control or format characters; undefined otherwise. */
export function normaliseNickname(raw: string): string | undefined {
  const nickname = raw.normalize('NFC').trim();
  const length = [...nickname].length;
  if (length === 0 || length > NICKNAME_MAX_LENGTH || CONTROL.test(nickname)) return undefined;
  return nickname;
}

const isAgeBand = (value: unknown): value is AgeBand =>
  typeof value === 'string' && (AGE_BANDS as readonly string[]).includes(value);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const NEW_CHILD_FIELDS = new Set(['nickname', 'ageBand']);

/**
 * Validates a new child from the HTTP body. Any field other than the nickname and the age
 * band is refused, so no other personal data can slip in (DM-04).
 */
export function parseNewChildProfile(body: unknown): NewChildProfile | undefined {
  if (!isObject(body) || Object.keys(body).some((k) => !NEW_CHILD_FIELDS.has(k))) {
    return undefined;
  }
  const nickname =
    typeof body['nickname'] === 'string' ? normaliseNickname(body['nickname']) : undefined;
  const ageBand = body['ageBand'] ?? null;
  if (nickname === undefined || (ageBand !== null && !isAgeBand(ageBand))) return undefined;
  return { nickname, ageBand };
}

/**
 * The consent gate for routines (PRV-02): returns the child when the parent consented to the
 * current wording. Throws ChildNotFoundError (404) or ConsentRequiredError (403). The
 * routines module calls this before it creates a routine for a child.
 */
export async function requireRoutineConsent(
  store: ChildProfileStore,
  accountId: string,
  childId: string,
): Promise<ChildProfile> {
  const child = await store.get(accountId, childId);
  if (!child) throw new ChildNotFoundError();
  if (!child.consentGiven) throw new ConsentRequiredError();
  return child;
}

type Row = Record<string, unknown>;
const P = CHILD_TABLES.profile;
const C = CHILD_TABLES.consent;

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

const ageBandOf = (value: unknown): AgeBand | null => (isAgeBand(value) ? value : null);

function toConsent(row: Row): ChildConsent {
  const locale = row['locale'];
  if (!isConsentLocale(locale)) throw new Error('child_consents: unknown locale');
  return {
    wordingVersion: String(row['wording_version']),
    locale,
    givenAt: toDate(row['given_at']),
  };
}

function toChild(row: Row, consentGiven: boolean): ChildProfile {
  return {
    id: String(row['id']),
    nickname: String(row['nickname']),
    ageBand: ageBandOf(row['age_band']),
    createdAt: toDate(row['created_at']),
    consentGiven,
  };
}

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function memoryStore(db: MemoryAccountsDatabase): ChildProfileStore {
  const profiles = () => table(db, P);
  const consents = () => table(db, C);
  const symbolChoices = () => table(db, CHILD_TABLES.symbolChoice);
  const routineVersions = () => table(db, CHILD_TABLES.routineVersion);
  const find = (accountId: string, childId: string) =>
    profiles().find((p) => p['id'] === childId && p['account_id'] === accountId);
  const consented = (childId: unknown) =>
    consents().some(
      (c) => c['child_id'] === childId && c['wording_version'] === CHILD_CONSENT_WORDING_VERSION,
    );
  const removeWhere = (rows: Row[], drop: (row: Row) => boolean) => {
    const kept = rows.filter((r) => !drop(r));
    const removed = rows.length - kept.length;
    rows.splice(0, rows.length, ...kept);
    return removed;
  };

  return {
    list: (accountId) =>
      Promise.resolve(
        profiles()
          .filter((p) => p['account_id'] === accountId)
          .map((p) => toChild(p, consented(p['id']))),
      ),
    create(accountId, child) {
      const row = {
        id: randomUUID(),
        account_id: accountId,
        workspace_id: null,
        nickname: child.nickname,
        age_band: child.ageBand,
        created_at: new Date(),
      };
      profiles().push(row);
      return Promise.resolve(toChild(row, false));
    },
    get(accountId, childId) {
      const row = find(accountId, childId);
      return Promise.resolve(row ? toChild(row, consented(row['id'])) : null);
    },
    remove(accountId, childId) {
      if (!find(accountId, childId)) return Promise.resolve(false);
      removeWhere(consents(), (c) => c['child_id'] === childId);
      removeWhere(symbolChoices(), (c) => c['child_id'] === childId);
      removeWhere(table(db, CHILD_TABLES.routineSnapshot), (r) => r['child_id'] === childId);
      removeWhere(routineVersions(), (r) => r['child_id'] === childId);
      removeWhere(table(db, CHILD_TABLES.photo), (r) => r['child_id'] === childId);
      removeWhere(table(db, CHILD_TABLES.pdf), (r) => r['child_id'] === childId);
      removeWhere(profiles(), (p) => p['id'] === childId);
      return Promise.resolve(true);
    },
    recordConsent(accountId, childId, wordingVersion, locale) {
      if (!find(accountId, childId)) return Promise.resolve(null);
      let row = consents().find(
        (c) => c['child_id'] === childId && c['wording_version'] === wordingVersion,
      );
      if (!row) {
        row = {
          id: randomUUID(),
          child_id: childId,
          account_id: accountId,
          workspace_id: null,
          wording_version: wordingVersion,
          locale,
          given_at: new Date(),
        };
        consents().push(row);
      }
      return Promise.resolve(toConsent(row));
    },
  };
}

// PostgreSQL -------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SELECT_CHILD = `
  SELECT p.id, p.nickname, p.age_band, p.created_at,
         EXISTS (SELECT 1 FROM ${C} c WHERE c.child_id = p.id AND c.wording_version = $2)
           AS consent_given
    FROM ${P} p`;

function postgresStore(connect: () => Promise<SqlClient & { release(): void }>): ChildProfileStore {
  const run = async <T>(work: (client: SqlClient) => Promise<T>): Promise<T> => {
    const client = await connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  };
  const fromRow = (row: Row) => toChild(row, row['consent_given'] === true);

  return {
    list: (accountId) =>
      run(async (client) => {
        const { rows } = await client.query(
          `${SELECT_CHILD} WHERE p.account_id = $1 ORDER BY p.created_at, p.id`,
          [accountId, CHILD_CONSENT_WORDING_VERSION],
        );
        return rows.map(fromRow);
      }),
    create: (accountId, child) =>
      run(async (client) => {
        const { rows } = await client.query(
          `INSERT INTO ${P} (account_id, nickname, age_band) VALUES ($1, $2, $3)
           RETURNING id, nickname, age_band, created_at`,
          [accountId, child.nickname, child.ageBand],
        );
        const row = rows[0];
        if (!row) throw new Error('child_profiles: insert returned no row');
        return toChild(row, false);
      }),
    get: (accountId, childId) =>
      UUID.test(childId)
        ? run(async (client) => {
            const { rows } = await client.query(
              `${SELECT_CHILD} WHERE p.account_id = $1 AND p.id = $3`,
              [accountId, CHILD_CONSENT_WORDING_VERSION, childId],
            );
            return rows[0] ? fromRow(rows[0]) : null;
          })
        : Promise.resolve(null),
    remove: (accountId, childId) =>
      UUID.test(childId)
        ? run(async (client) => {
            // Consents, symbol choices and routine versions go with the child (ON DELETE
            // CASCADE).
            const { rowCount } = await client.query(
              `DELETE FROM ${P} WHERE id = $1 AND account_id = $2`,
              [childId, accountId],
            );
            return (rowCount ?? 0) > 0;
          })
        : Promise.resolve(false),
    recordConsent: (accountId, childId, wordingVersion, locale) =>
      UUID.test(childId)
        ? run(async (client) => {
            await client.query(
              `INSERT INTO ${C} (child_id, account_id, wording_version, locale)
               SELECT id, account_id, $3, $4 FROM ${P} WHERE id = $1 AND account_id = $2
               ON CONFLICT (child_id, wording_version) DO NOTHING`,
              [childId, accountId, wordingVersion, locale],
            );
            const { rows } = await client.query(
              `SELECT wording_version, locale, given_at FROM ${C}
               WHERE child_id = $1 AND account_id = $2 AND wording_version = $3`,
              [childId, accountId, wordingVersion],
            );
            const row = rows[0];
            return row ? toConsent(row) : null;
          })
        : Promise.resolve(null),
  };
}

/** The child profile store on the accounts module's database. */
export function childProfileStore(database: AccountsStore): ChildProfileStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

export interface DeletedChildData {
  childProfiles: number;
  childConsents: number;
}

/** Deletes every child profile and consent of the account on the caller's transaction. */
export async function deleteAccountChildData(
  client: SqlClient,
  accountId: string,
): Promise<DeletedChildData> {
  const consents = await client.query(`DELETE FROM ${C} WHERE account_id = $1`, [accountId]);
  const profiles = await client.query(`DELETE FROM ${P} WHERE account_id = $1`, [accountId]);
  return { childProfiles: profiles.rowCount ?? 0, childConsents: consents.rowCount ?? 0 };
}

/** Symbol choices of the account's children by internal child ID (symbol-choices.ts). */
export type SymbolChoicesByChild = ReadonlyMap<string, SymbolChoiceExport[]>;

/** Routines of the account's children by internal child ID (routine-versions.ts). */
export type RoutinesOfChildren = ReadonlyMap<string, RoutineExport[]>;

/** Photos of the account's children by internal child ID (photos.ts). */
export type PhotosOfChildren = ReadonlyMap<string, PhotoExport[]>;

/** Stored PDFs of the account's children by internal child ID (routine-pdfs.ts). */
export type PdfsOfChildren = ReadonlyMap<string, PdfExport[]>;

function toExport(
  profiles: Row[],
  consents: Row[],
  symbolChoices: SymbolChoicesByChild,
  routines: RoutinesOfChildren,
  photos: PhotosOfChildren,
  pdfs: PdfsOfChildren,
): ChildExport[] {
  return profiles.map((p) => ({
    nickname: String(p['nickname']),
    ageBand: ageBandOf(p['age_band']),
    createdAt: toDate(p['created_at']).toISOString(),
    consents: consents
      .filter((c) => c['child_id'] === p['id'])
      .map((c) => {
        const consent = toConsent(c);
        return { ...consent, givenAt: consent.givenAt.toISOString() };
      }),
    symbolChoices: symbolChoices.get(String(p['id'])) ?? [],
    routines: routines.get(String(p['id'])) ?? [],
    photos: photos.get(String(p['id'])) ?? [],
    pdfs: pdfs.get(String(p['id'])) ?? [],
  }));
}

export function exportAccountChildDataMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
  symbolChoices: SymbolChoicesByChild,
  routines: RoutinesOfChildren,
  photos: PhotosOfChildren,
  pdfs: PdfsOfChildren,
): ChildExport[] {
  return toExport(
    table(db, P).filter((p) => p['account_id'] === accountId),
    table(db, C).filter((c) => c['account_id'] === accountId),
    symbolChoices,
    routines,
    photos,
    pdfs,
  );
}

export async function exportAccountChildDataPostgres(
  client: SqlClient,
  accountId: string,
  symbolChoices: SymbolChoicesByChild,
  routines: RoutinesOfChildren,
  photos: PhotosOfChildren,
  pdfs: PdfsOfChildren,
): Promise<ChildExport[]> {
  const profiles = await client.query(
    `SELECT id, nickname, age_band, created_at FROM ${P}
     WHERE account_id = $1 ORDER BY created_at, id`,
    [accountId],
  );
  const consents = await client.query(
    `SELECT child_id, wording_version, locale, given_at FROM ${C}
     WHERE account_id = $1 ORDER BY given_at, wording_version`,
    [accountId],
  );
  return toExport(profiles.rows, consents.rows, symbolChoices, routines, photos, pdfs);
}
