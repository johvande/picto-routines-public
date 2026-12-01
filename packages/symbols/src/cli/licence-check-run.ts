import { checkLicences, formatLicenceProblem } from '../licence-gate.js';
import type { SymbolRepository } from '../repository.js';
import { profileFor, type SymbolSetConfig } from '../symbol-sets-config.js';
import { parseLicenceCheckArgs } from './licence-check-args.js';

// Body of `pnpm symbols:licence-check`, with its I/O passed in so the exit code is tested.
// Output holds set IDs, versions and reason codes only.

export interface LicenceCheckDeps {
  argv: string[];
  env: Record<string, string | undefined>;
  loadConfig(): Promise<SymbolSetConfig>;
  openRepository(databaseUrl: string): { repo: SymbolRepository; close(): Promise<void> };
  out(line: string): void;
  err(line: string): void;
}

const PREFIX = 'symbols:licence-check:';
const reason = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}` : 'error';

/** 1 when a release profile has a problem or the check cannot run; otherwise 0. */
export async function runLicenceCheck(deps: LicenceCheckDeps): Promise<number> {
  const log = (message: string) => deps.out(`${PREFIX} ${message}`);
  const fail = (message: string) => {
    deps.err(`${PREFIX} ${message}`);
    return 1;
  };

  let name;
  let profile;
  try {
    name = parseLicenceCheckArgs(deps.argv, deps.env).profile;
    profile = profileFor(await deps.loadConfig(), name);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'bad arguments');
  }
  const databaseUrl = deps.env['PICTO_DATABASE_URL']?.trim();
  if (!databaseUrl) return fail('PICTO_DATABASE_URL is not set');

  const { repo, close } = deps.openRepository(databaseUrl);
  try {
    const result = await checkLicences(repo, profile);
    log(
      `profile ${name} (${result.release ? 'release' : 'non-release'}), ${profile.enabledSets.length} enabled sets`,
    );
    for (const set of profile.enabledSets) log(`enabled ${set.setId} ${set.setVersion}`);
    for (const problem of result.problems) {
      const line = formatLicenceProblem(problem);
      if (result.release) deps.err(`${PREFIX} FAIL ${line}`);
      else log(`warning (not a release profile) ${line}`);
    }
    if (!result.ok) return fail('failed: this profile must not be released');
    log('passed');
    return 0;
  } catch (error) {
    return fail(`failed: ${reason(error)}`);
  } finally {
    await close();
  }
}
