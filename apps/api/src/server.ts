import pg from 'pg';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { dependencyCheckers } from './health/adapters.js';
import {
  DevMailbox,
  SmtpEmailSender,
  createAccounts,
  createSmtpTransport,
  limitMagicLinksPerAddress,
  createS3PhotoStore,
  devMailboxPrintsLinks,
  type Accounts,
} from './modules/accounts/index.js';
import { composeRoutines, isPipelineConfigError } from './compose-routines.js';
import {
  loadProviders,
  selectProviders,
  type GateClearance,
  type ProviderListEntry,
} from './modules/llm/index.js';
import { readTextLocales } from './modules/routines/index.js';
import { buildRoutinesPipeline } from './routines-pipeline.js';
import {
  createPgCreditsSource,
  createPgSymbolPickerSource,
  createPgSymbolUseCheck,
  readEnabledSets,
  readSymbolSetProfile,
} from './modules/symbols/index.js';

const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? '127.0.0.1';

const config = loadConfig(process.env);
// An unknown profile or a broken config/symbol-sets.json stops the server at start.
const enabledSets = await readEnabledSets(config.profile);
// A broken providers config also stops the server: the privacy settings list it (S-21). So
// does any provider gate finding on the file actually loaded (S-13 review, PRV-04). The
// message names provider IDs and fixed problems only. The file follows PICTO_ENV (S13-8) and
// its clearance goes to the router (S13-14).
const providersConfigPath = selectProviders(config.profile, config.llmProvidersConfigPath);
let providers: ProviderListEntry[];
let clearance: GateClearance;
try {
  ({ providers, clearance } = await loadProviders(providersConfigPath));
} catch (err) {
  console.error(`api: not starting: ${err instanceof Error ? err.message : 'providers config'}`);
  process.exit(1);
}
const pool = config.databaseUrl
  ? new pg.Pool({ connectionString: config.databaseUrl, max: 4 })
  : undefined;
// An idle client that loses its connection must not crash the server; the next query fails.
pool?.on('error', (err) => console.error(`api: database pool error: ${err.name}`));
const credits = pool
  ? createPgCreditsSource(async (sql, values) => (await pool.query(sql, values)).rows, enabledSets)
  : undefined;
// The symbol picker (S-23) reads the same symbol tables; no LLM or user data involved.
const symbolPicker = pool
  ? createPgSymbolPickerSource(
      async (sql, values) => (await pool.query(sql, values)).rows,
      enabledSets,
    )
  : undefined;

// Login needs the secret, the database and an email sender. With SMTP settings (SEC-3) login
// works in any profile; without them only the dev mailbox exists, and only in development and
// test (ADR-0083 A4, S19-9). Either way, login links are limited per address (S19-3).
const mailboxProfiles = new Set(['development', 'test']);
let accounts: Accounts | undefined;
const accountsLog = (line: string) => console.log(line);
const emailSender = config.smtp
  ? new SmtpEmailSender({
      transport: createSmtpTransport(config.smtp),
      from: config.smtp.from,
      log: accountsLog,
    })
  : mailboxProfiles.has(config.profile)
    ? new DevMailbox({ log: accountsLog, printLinks: devMailboxPrintsLinks(process.env) })
    : undefined;
if (config.smtp && (process.env['PICTO_ENV'] ?? '').trim() === '') {
  // S19-9: a real mail server means a real deployment, which must name its profile.
  console.error('api: not starting: PICTO_ENV must be set when PICTO_SMTP_HOST is');
  process.exit(1);
}
if (!config.auth || !pool) {
  console.log('api: login is off (needs PICTO_AUTH_SECRET and PICTO_DATABASE_URL)');
} else if (!emailSender) {
  console.log(`api: login is off in profile ${config.profile} (no email: set PICTO_SMTP_HOST)`);
} else {
  console.log(`api: login emails go to ${config.smtp ? 'the SMTP server' : 'the dev mailbox'}`);
  accounts = createAccounts({
    database: { kind: 'postgres', pool },
    secret: config.auth.secret,
    aiKeySecret: config.auth.aiKeySecret,
    publicUrl: config.auth.publicUrl,
    emailSender: limitMagicLinksPerAddress(emailSender, { log: accountsLog }),
    log: accountsLog,
    providers,
    // Parent photos (S-26) in the private bucket; without S3 the photo routes answer 503.
    photoFiles: config.s3 ? createS3PhotoStore(config.s3) : undefined,
  });
}

// The routines module (S22-2 and the stories after it) needs login, the database and the
// private bucket; without them its routes answer 503 routines-unavailable. A pipeline that
// cannot start leaves the routines off, with the error name logged (never a message: it could
// quote a label); a broken config file stops the server (W-3).
const log = (line: string) => console.log(line);
const routines = await composeRoutines({
  accounts,
  publicUrl: config.auth?.publicUrl,
  textLocale: await readTextLocales(),
  symbolUse: createPgSymbolUseCheck(
    async (sql, values) => (pool ? (await pool.query(sql, values)).rows : []),
    await readSymbolSetProfile(config.profile),
  ),
  log,
  pipeline: async (photo) => {
    const [set] = enabledSets;
    if (!set) {
      log(`api: routines are off (profile ${config.profile} enables no symbol set)`);
      return undefined;
    }
    // Always there when accounts have the private bucket; checked for the types.
    if (!pool || !config.s3 || !accounts) return undefined;
    try {
      return await buildRoutinesPipeline({
        providersConfigPath,
        clearance,
        accounts,
        photo,
        pool,
        s3: config.s3,
        set,
        embeddings: config.embeddings,
        log,
        llmTotalMax: config.llmTotalMax,
      });
    } catch (err) {
      // The name only: a message could quote config values.
      if (isPipelineConfigError(err)) {
        console.error(`api: not starting: routines pipeline config (${(err as Error).name})`);
        process.exit(1);
      }
      log(
        `api: routines are off: pipeline did not start (${err instanceof Error ? err.name : 'error'})`,
      );
      return undefined;
    }
  },
});

const app = buildApp({
  trustProxy: process.env['PICTO_TRUST_PROXY'] === '1',
  dependencyCheckers: dependencyCheckers(config),
  credits,
  symbolPicker,
  accounts,
  routines,
  photos:
    accounts?.photos && config.auth
      ? {
          service: accounts.service,
          children: accounts.children,
          photos: accounts.photos,
          publicUrl: config.auth.publicUrl,
        }
      : undefined,
  // Stored PDFs (S-25) in the same private bucket; the routines module's export saves them.
  pdfs:
    accounts?.pdfs && config.auth
      ? {
          service: accounts.service,
          children: accounts.children,
          pdfs: accounts.pdfs,
          publicUrl: config.auth.publicUrl,
        }
      : undefined,
});

// Inactivity purge (PRV-05, SEC-6): a minute after start, then every 6 hours. The timers do
// not keep the process alive; a failed run is logged by error name and tried again later.
if (accounts?.inactivity) {
  const purge = accounts.inactivity;
  const runPurge = () =>
    void purge
      .run()
      .catch((err: unknown) =>
        console.error(`api: inactivity run failed (${err instanceof Error ? err.name : 'error'})`),
      );
  setTimeout(runPurge, 60_000).unref();
  setInterval(runPurge, 6 * 60 * 60 * 1000).unref();
}

try {
  await app.listen({ port, host });
} catch (err) {
  console.error(err);
  process.exit(1);
}
