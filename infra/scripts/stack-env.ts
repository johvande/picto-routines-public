// Runs a command with the local stack's PICTO_* settings (from the gitignored
// infra/compose/.env) added to its env. Prints nothing itself, so no credential
// reaches the terminal. Without the file the command runs with the env unchanged
// (CI, staging). Usage: tsx infra/scripts/stack-env.ts <command> [args...]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvFile, withStackEnv } from '../src/dev-env';

const envFile = join(dirname(fileURLToPath(import.meta.url)), '..', 'compose', '.env');
const [command, ...args] = process.argv.slice(2);
if (!command) {
  console.error('stack-env: usage: stack-env.ts <command> [args...]');
  process.exit(2);
}

const stack = existsSync(envFile) ? parseEnvFile(readFileSync(envFile, 'utf8')) : undefined;
const result = spawnSync(command, args, {
  stdio: 'inherit',
  env: withStackEnv(process.env, stack),
});
if (result.error) console.error(`stack-env: could not run ${command}: ${result.error.name}`);
process.exit(result.status ?? 1);
