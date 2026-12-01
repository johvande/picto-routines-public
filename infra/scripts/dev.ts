// `pnpm dev` and friends (S-03). Usage: tsx infra/scripts/dev.ts <up|apps|env|down|models>
//   up      start the compose stack, create the buckets, then run web and api
//   apps    run web and api only (no container runtime needed)
//   env     fill in missing local credentials in infra/compose/.env (no containers)
//   down    stop the compose stack (volumes are kept)
//   models  download the dev models once (calls outside services, see models.yml)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  withStackEnv,
  completeStackEnv,
  missingModelKeys,
  parseEnvFile,
  renderEnvFile,
  type StackEnv,
} from '../src/dev-env';

const composeDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'compose');
const envFile = join(composeDir, '.env');
const devFile = join(composeDir, 'dev.yml');
const modelsFile = join(composeDir, 'models.yml');

function readStackEnv(): StackEnv {
  return existsSync(envFile) ? parseEnvFile(readFileSync(envFile, 'utf8')) : {};
}

function ensureStackEnv(): StackEnv {
  const { env, changed } = completeStackEnv(readStackEnv(), (n) => randomBytes(n).toString('hex'));
  if (changed) {
    writeFileSync(envFile, renderEnvFile(env), { mode: 0o600 });
    console.log(`dev: wrote ${envFile}`);
  }
  return env;
}

function fail(message: string): never {
  console.error(`dev: ${message}`);
  process.exit(1);
}

function requireCompose(): void {
  const result = spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' });
  if (result.error || result.status !== 0) {
    fail(
      'no container runtime with `docker compose` found. Install one (README, "First run on macOS"), ' +
        'or run `pnpm dev:apps` to start web and api without the stack.',
    );
  }
}

function compose(file: string, args: string[]): void {
  const result = spawnSync('docker', ['compose', '-f', file, '--env-file', envFile, ...args], {
    stdio: 'inherit',
  });
  if (result.status !== 0) fail(`docker compose ${args.join(' ')} failed`);
}

/** A PICTO_ value set in the shell wins over the stack's (README "Demo on the Mac GPU"). */
function runApps(stack: StackEnv | undefined): void {
  const child = spawn('pnpm', ['exec', 'turbo', 'run', 'dev'], {
    stdio: 'inherit',
    env: withStackEnv(process.env, stack),
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('exit', (code) => process.exit(code ?? 0));
}

const command = process.argv[2] ?? 'up';

switch (command) {
  case 'up': {
    requireCompose();
    const env = ensureStackEnv();
    compose(devFile, ['up', '--detach', '--wait']);
    compose(devFile, ['--profile', 'init', 'run', '--rm', 's3-init']);
    if (missingModelKeys(env).length > 0) {
      console.log('dev: no models configured yet; see README "First run on macOS".');
    }
    console.log('dev: stack is up. Dependency health: http://127.0.0.1:3000/health/dependencies');
    runApps(env);
    break;
  }
  case 'apps':
    runApps(existsSync(envFile) ? readStackEnv() : undefined);
    break;
  case 'env':
    // Fills in missing local credentials (such as the S-19 auth secret) without a container
    // runtime. Prints the file path only, never a value.
    ensureStackEnv();
    break;
  case 'down':
    requireCompose();
    ensureStackEnv();
    compose(devFile, ['down']);
    break;
  case 'models': {
    requireCompose();
    const missing = missingModelKeys(ensureStackEnv());
    if (missing.length > 0) fail(`set ${missing.join(', ')} in ${envFile} first`);
    for (const service of ['llm-model', 'embedding-model', 'stt-model']) {
      compose(modelsFile, ['run', '--rm', service]);
    }
    break;
  }
  default:
    fail(`unknown command ${command}; use up, apps, env, down or models`);
}
