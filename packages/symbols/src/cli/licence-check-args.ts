export interface LicenceCheckArgs {
  profile: string;
}

export const DEFAULT_PROFILE = 'development';

/** `[--profile <name>]`, also as `--profile=<name>`. Defaults to PICTO_ENV, then development. */
export function parseLicenceCheckArgs(
  argv: string[],
  env: Record<string, string | undefined>,
): LicenceCheckArgs {
  let profile: string | undefined;
  const args = argv.filter((a) => a !== '--');
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (name !== '--profile') throw new Error(`unknown option ${name}`);
    const value = eq === -1 ? args[(i += 1)] : arg.slice(eq + 1);
    if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
    profile = value;
  }
  return { profile: profile ?? (env['PICTO_ENV']?.trim() || DEFAULT_PROFILE) };
}
