import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MigrationChecksumError,
  moduleMigrationSources,
  readMigrationFiles,
  runMigrations,
} from './migrate.js';

describe('moduleMigrationSources', () => {
  it('includes the symbols module migrations', () => {
    const symbols = moduleMigrationSources().find((s) => s.module === 'symbols');
    expect(symbols && existsSync(join(symbols.dir, '0001_symbol_library.sql'))).toBe(true);
  });

  it('includes the accounts module migrations from the API source tree', () => {
    const accounts = moduleMigrationSources().find((s) => s.module === 'accounts');
    expect(accounts?.dir).toMatch(/apps\/api\/src\/modules\/accounts\/migrations$/);
    expect(accounts && existsSync(join(accounts.dir, '0001_auth_tables.sql'))).toBe(true);
  });
});

describe('readMigrationFiles', () => {
  it('reads numbered SQL files in order and ignores other files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'migrations-'));
    await writeFile(join(dir, '0002_b.sql'), 'SELECT 2;');
    await writeFile(join(dir, '0001_a.sql'), 'SELECT 1;');
    await writeFile(join(dir, 'README.md'), 'not a migration');
    const files = await readMigrationFiles(dir);
    expect(files.map((f) => f.name)).toEqual(['0001_a.sql', '0002_b.sql']);
    expect(files[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

const databaseUrl = process.env['PICTO_DATABASE_URL'];
if (databaseUrl) {
  describe('runMigrations (database)', () => {
    const schema = `migrate_test_${randomBytes(6).toString('hex')}`;
    let client: pg.Client;
    let dir: string;

    beforeAll(async () => {
      client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      // In public, so the symbols migration never installs it into the throwaway schema.
      await client.query('CREATE EXTENSION IF NOT EXISTS vector SCHEMA public');
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}, public`);
      dir = await mkdtemp(join(tmpdir(), 'migrations-'));
      await writeFile(join(dir, '0001_create.sql'), 'CREATE TABLE things (id int PRIMARY KEY);');
    });
    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await client.end();
    });

    it('applies new migrations once and records them', async () => {
      const sources = [{ module: 'test', dir }];
      expect(await runMigrations(client, sources)).toEqual({
        applied: ['test/0001_create.sql'],
        skipped: [],
      });
      expect(await runMigrations(client, sources)).toEqual({
        applied: [],
        skipped: ['test/0001_create.sql'],
      });
      const { rows } = await client.query('SELECT module, name FROM schema_migrations');
      expect(rows).toEqual([{ module: 'test', name: '0001_create.sql' }]);
    });

    it('refuses an applied migration whose file changed', async () => {
      await writeFile(join(dir, '0001_create.sql'), 'CREATE TABLE things (id bigint PRIMARY KEY);');
      await expect(runMigrations(client, [{ module: 'test', dir }])).rejects.toThrow(
        MigrationChecksumError,
      );
    });

    it('rolls back a failing migration and records nothing for it', async () => {
      const bad = await mkdtemp(join(tmpdir(), 'migrations-'));
      await writeFile(
        join(bad, '0001_bad.sql'),
        'CREATE TABLE half (id int); SELECT no_such_function();',
      );
      await expect(runMigrations(client, [{ module: 'bad', dir: bad }])).rejects.toThrow();
      const { rows } = await client.query(`SELECT to_regclass('half') AS t, count(*)::int AS n
        FROM schema_migrations WHERE module = 'bad'`);
      expect(rows).toEqual([{ t: null, n: 0 }]);
    });

    it('applies the real module migrations', async () => {
      const result = await runMigrations(client, moduleMigrationSources());
      expect(result.applied).toContain('symbols/0001_symbol_library.sql');
      const { rows } = await client.query(`SELECT to_regclass('symbol_embeddings')::text AS t`);
      expect(rows[0]?.t).toBe('symbol_embeddings');
    });
  });
} else {
  describe.skip('runMigrations (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
