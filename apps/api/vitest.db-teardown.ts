// Global setup of the API tests (S10-7): the database test files no longer drop their
// throwaway schemas themselves, because a drop while another file's Better Auth instance
// introspects the database makes that instance fail (PostgreSQL 3F000). The schemas are
// dropped here once, after all test files. Only schemas of the API test name patterns that
// did not exist when this run started are dropped. Without PICTO_DATABASE_URL it does nothing.
import pg from 'pg';

const TEST_SCHEMA =
  /^(migrate|accounts|children|symbol_choices|opt_ins|credits|dist_boot)_test_[0-9a-f]{12}$/;

async function testSchemas(databaseUrl: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>(
      `SELECT nspname AS name FROM pg_namespace WHERE nspname LIKE '%\\_test\\_%'`,
    );
    return rows.map((r) => r.name).filter((name) => TEST_SCHEMA.test(name));
  } finally {
    await client.end();
  }
}

export default async function setup() {
  const databaseUrl = process.env['PICTO_DATABASE_URL'];
  if (!databaseUrl) return undefined;
  const before = new Set(await testSchemas(databaseUrl));
  return async function teardown() {
    const created = (await testSchemas(databaseUrl)).filter((name) => !before.has(name));
    if (created.length === 0) return;
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      // The names match TEST_SCHEMA (letters, digits and underscores only).
      for (const name of created) await client.query(`DROP SCHEMA ${name} CASCADE`);
    } finally {
      await client.end();
    }
  };
}
