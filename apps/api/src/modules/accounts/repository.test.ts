import { describe, expect, it } from 'vitest';
import {
  AccountFilesLeftError,
  changeAccountEmail,
  deleteAccount,
  exportAccountAuthData,
} from './index.js';

function fakePool(
  failOn?: RegExp,
  {
    emailTaken = false,
    failure = () => new Error('boom') as Error,
    stored = {} as Partial<Record<'child_photos' | 'routine_pdfs', Record<string, unknown>[]>>,
  } = {},
) {
  const statements: string[] = [];
  let released = false;
  let connects = 0;
  const client = {
    query(text: string) {
      statements.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
      if (failOn?.test(text)) return Promise.reject(failure());
      const files = /^SELECT id, object_version FROM (child_photos|routine_pdfs)\b/.exec(
        text.trim(),
      );
      if (files) {
        const rows = stored[files[1] as 'child_photos' | 'routine_pdfs'] ?? [];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      if (/^SELECT 1/i.test(text.trim())) {
        return Promise.resolve({ rows: emailTaken ? [{ '?column?': 1 }] : [], rowCount: 0 });
      }
      // No children, opt-ins or symbol choices: those rows are covered by the database tests
      // (pg-children.test.ts, pg-opt-ins.test.ts, pg-symbol-choices.test.ts).
      if (
        /^SELECT[\s\S]*FROM (child_|account_opt_ins|account_symbol_defaults)/i.test(text.trim())
      ) {
        return Promise.resolve({ rows: [], rowCount: 0 });
      }
      if (/^SELECT/i.test(text.trim())) {
        return Promise.resolve({ rows: [{ email: 'a@example.org' }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 1 });
    },
    release() {
      released = true;
    },
  };
  return {
    pool: { connect: () => Promise.resolve(void (connects += 1)).then(() => client) },
    statements,
    released: () => released,
    connects: () => connects,
  };
}

const noFiles = {
  deleteAccountFiles: () => Promise.resolve(),
  deleteFiles: () => Promise.resolve(),
};
const NO_FILES = { photoFiles: noFiles, pdfFiles: noFiles };

describe('deleteAccount', () => {
  it('deletes everything in one transaction', async () => {
    const { pool, statements, released } = fakePool();
    await deleteAccount(pool, 'user-1', NO_FILES);
    expect(statements[0]).toBe('BEGIN');
    expect(statements.at(-1)).toBe('COMMIT');
    // Login data (6 tables) plus child consents and child profiles (S-20), opt-in
    // records (S-21), child symbol choices and account defaults (S-10) and routine versions
    // (S-23), photo records (S-26), stored PDF records (S-25), snapshot names (S-29) and the
    // parent's own AI key (ADR-0089).
    expect(statements.filter((s) => s.startsWith('DELETE'))).toHaveLength(16);
    expect(statements).toContain('DELETE FROM account_ai_keys');
    expect(statements.indexOf('DELETE FROM routine_snapshots')).toBeGreaterThan(0);
    expect(statements.indexOf('DELETE FROM routine_snapshots')).toBeLessThan(
      statements.indexOf('DELETE FROM routine_versions'),
    );
    expect(statements).toContain('DELETE FROM routine_pdfs');
    expect(statements.indexOf('DELETE FROM routine_pdfs')).toBeLessThan(
      statements.indexOf('DELETE FROM child_profiles'),
    );
    expect(statements).toContain('DELETE FROM child_photos');
    expect(statements.indexOf('DELETE FROM child_photos')).toBeLessThan(
      statements.indexOf('DELETE FROM child_profiles'),
    );
    expect(statements).toContain('DELETE FROM routine_versions');
    expect(statements.indexOf('DELETE FROM routine_versions')).toBeLessThan(
      statements.indexOf('DELETE FROM child_profiles'),
    );
    expect(statements).toContain('DELETE FROM child_symbol_choices');
    expect(statements).toContain('DELETE FROM account_symbol_defaults');
    expect(statements.indexOf('DELETE FROM child_symbol_choices')).toBeLessThan(
      statements.indexOf('DELETE FROM child_profiles'),
    );
    expect(statements).toContain('DELETE FROM child_consents');
    expect(statements).toContain('DELETE FROM child_profiles');
    expect(statements).toContain('DELETE FROM account_opt_ins');
    // The opt-in delete trigger (0005) allows it only for the account named in the
    // transaction-local purge setting, so that is set first.
    const purge = statements.indexOf("SELECT set_config('picto.purge_account', $1,");
    expect(purge).toBeGreaterThan(0);
    expect(purge).toBeLessThan(statements.indexOf('DELETE FROM account_opt_ins'));
    expect(released()).toBe(true);
  });

  it('rolls back and rethrows when a delete fails', async () => {
    const { pool, statements, released } = fakePool(/DELETE FROM auth_passkey/);
    await expect(deleteAccount(pool, 'user-1', NO_FILES)).rejects.toThrow('boom');
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(released()).toBe(true);
  });

  /** Files fakes that note each call next to the last SQL statement run so far. */
  const recordingFiles = (statements: string[]) => {
    const seen: string[] = [];
    const files = (name: string) => ({
      deleteAccountFiles: async (accountId: string) =>
        void seen.push(`${name} ${accountId} at ${statements.at(-1) ?? 'start'}`),
      deleteFiles: async (records: readonly { id: string; objectVersion: string | null }[]) =>
        void seen.push(
          `${name} [${records.map((r) => `${r.id}@${r.objectVersion ?? '-'}`).join(' ')}] at ${statements.at(-1) ?? 'start'}`,
        ),
    });
    return { seen, photoFiles: files('photos'), pdfFiles: files('pdfs') };
  };

  it('deletes the photo and PDF files of every record before the transaction (S-26, S-25)', async () => {
    const { pool, statements } = fakePool();
    const { seen, photoFiles, pdfFiles } = recordingFiles(statements);
    await deleteAccount(pool, 'user-1', { photoFiles, pdfFiles });
    expect(seen.slice(0, 2)).toEqual(['photos user-1 at start', 'pdfs user-1 at start']);
    expect(statements[0]).toBe('BEGIN');
  });

  it('deletes nothing in the database when a first-pass file delete fails', async () => {
    for (const failing of ['photoFiles', 'pdfFiles'] as const) {
      const { pool, statements } = fakePool();
      const files = recordingFiles(statements);
      const broken = {
        ...files,
        [failing]: {
          ...files[failing],
          deleteAccountFiles: () => Promise.reject(new Error('bucket down')),
        },
      };
      await expect(deleteAccount(pool, 'user-1', broken)).rejects.toThrow('bucket down');
      expect(statements).toEqual([]);
    }
  });

  // S-33 review: a record stored between the first pass and the transaction would keep its
  // bucket object after its row is gone. With the user row locked no new record can arrive (its
  // foreign key waits for the lock and fails once the user is gone), so the records listed then,
  // on the transaction's own connection, are all that is left; their files go after COMMIT.
  it('lists the remaining records on its own transaction and deletes their files after COMMIT', async () => {
    const { pool, statements, connects } = fakePool(undefined, {
      stored: {
        child_photos: [{ id: 'p1', object_version: 'v1' }],
        routine_pdfs: [{ id: 'd1', object_version: null }],
      },
    });
    const { seen, photoFiles, pdfFiles } = recordingFiles(statements);
    await deleteAccount(pool, 'user-1', { photoFiles, pdfFiles });
    expect(statements.slice(0, 4)).toEqual([
      'BEGIN',
      'SELECT id FROM',
      'SELECT id, object_version',
      'SELECT id, object_version',
    ]);
    expect(seen.slice(2)).toEqual(['photos [p1@v1] at COMMIT', 'pdfs [d1@-] at COMMIT']);
    // One connection: nothing inside the transaction waits for a second one from the pool.
    expect(connects()).toBe(1);
  });

  it('rolls back and deletes no listed file when a row delete fails', async () => {
    const { pool, statements } = fakePool(/DELETE FROM child_photos/, {
      stored: { child_photos: [{ id: 'p1', object_version: 'v1' }] },
    });
    const { seen, photoFiles, pdfFiles } = recordingFiles(statements);
    await expect(deleteAccount(pool, 'user-1', { photoFiles, pdfFiles })).rejects.toThrow('boom');
    expect(statements.at(-1)).toBe('ROLLBACK');
    expect(seen).toEqual(['photos user-1 at start', 'pdfs user-1 at start']);
  });

  it('reports files it could not delete after COMMIT with the deleted counts (S33-8)', async () => {
    const { pool, statements } = fakePool(undefined, {
      stored: { child_photos: [{ id: 'p1', object_version: 'v1' }] },
    });
    const files = recordingFiles(statements);
    const photoFiles = {
      ...files.photoFiles,
      deleteFiles: () => Promise.reject(new RangeError('bucket down')),
    };
    const error: unknown = await deleteAccount(pool, 'user-1', { ...files, photoFiles }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(AccountFilesLeftError);
    expect((error as AccountFilesLeftError).cause).toBeInstanceOf(RangeError);
    expect((error as AccountFilesLeftError).deleted.users).toBe(1);
    expect(statements.at(-1)).toBe('COMMIT');
    // The PDF files are still deleted when the photo files fail.
    expect(files.seen.at(-1)).toBe('pdfs [] at COMMIT');
  });
});

describe('exportAccountAuthData (PostgreSQL)', () => {
  it('reads login, child, opt-in, symbol choice and routine data in one read-only snapshot transaction', async () => {
    const { pool, statements, released } = fakePool();
    await exportAccountAuthData({ kind: 'postgres', pool }, 'user-1');
    expect(statements[0]).toBe('BEGIN ISOLATION LEVEL');
    expect(statements.at(-1)).toBe('COMMIT');
    // User, passkeys, children, consents, opt-ins, child symbol choices, account defaults,
    // routine versions, snapshot names (S-29), photos, stored PDFs (S-25).
    expect(statements.filter((s) => s.startsWith('SELECT'))).toHaveLength(11);
    expect(released()).toBe(true);
  });

  it('rolls back and rethrows when a read fails', async () => {
    const { pool, statements, released } = fakePool(/FROM child_consents/);
    await expect(exportAccountAuthData({ kind: 'postgres', pool }, 'user-1')).rejects.toThrow(
      'boom',
    );
    expect(statements).toContain('ROLLBACK');
    expect(released()).toBe(true);
  });
});

describe('changeAccountEmail (PostgreSQL)', () => {
  it('revokes sessions, deletes pending links and updates the email in one transaction', async () => {
    const { pool, statements, released } = fakePool();
    await changeAccountEmail({ kind: 'postgres', pool }, 'user-1', 'b@example.org');
    expect(statements[0]).toBe('BEGIN');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(statements).toEqual([
      'BEGIN',
      'SELECT email FROM',
      'SELECT 1 FROM',
      'DELETE FROM auth_session',
      'DELETE FROM auth_verification',
      'UPDATE auth_user SET',
      'COMMIT',
    ]);
    expect(released()).toBe(true);
  });

  it('rolls back when the update fails', async () => {
    const { pool, statements, released } = fakePool(/^UPDATE/);
    await expect(
      changeAccountEmail({ kind: 'postgres', pool }, 'user-1', 'b@example.org'),
    ).rejects.toThrow('boom');
    expect(statements).toContain('ROLLBACK');
    expect(statements).not.toContain('COMMIT');
    expect(released()).toBe(true);
  });

  it('maps a unique violation (address taken meanwhile) to email-in-use and rolls back', async () => {
    const { pool, statements, released } = fakePool(/^\s*UPDATE/, {
      failure: () => Object.assign(new Error('duplicate key'), { code: '23505' }),
    });
    await expect(
      changeAccountEmail({ kind: 'postgres', pool }, 'user-1', 'b@example.org'),
    ).rejects.toMatchObject({ code: 'email-in-use' });
    expect(statements.at(-1)).toBe('ROLLBACK');
    expect(released()).toBe(true);
  });

  it('changes nothing when the address belongs to another account', async () => {
    const { pool, statements } = fakePool(undefined, { emailTaken: true });
    await expect(
      changeAccountEmail({ kind: 'postgres', pool }, 'user-1', 'b@example.org'),
    ).rejects.toMatchObject({ code: 'email-in-use' });
    expect(statements.filter((s) => /^(DELETE|UPDATE)/.test(s))).toEqual([]);
    expect(statements.at(-1)).toBe('ROLLBACK');
  });
});
