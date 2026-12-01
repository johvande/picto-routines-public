export interface ImportArgs {
  setId: string;
  version: string;
  source?: string;
  reportDir?: string;
}

const OPTIONS = {
  '--set': 'setId',
  '--version': 'version',
  '--source': 'source',
  '--report-dir': 'reportDir',
} as const;

/** `--set <id> --version <v> [--source <dir>] [--report-dir <dir>]`, also as `--opt=value`. */
export function parseImportArgs(argv: string[]): ImportArgs {
  const out: Partial<Record<(typeof OPTIONS)[keyof typeof OPTIONS], string>> = {};
  const args = argv.filter((a) => a !== '--');
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    const key = OPTIONS[name as keyof typeof OPTIONS];
    if (!key) throw new Error(`unknown option ${name}`);
    const value = eq === -1 ? args[(i += 1)] : arg.slice(eq + 1);
    if (!value || value.startsWith('--')) throw new Error(`${name} needs a value`);
    out[key] = value;
  }
  if (!out.setId) throw new Error('--set is required');
  if (!out.version) throw new Error('--version is required');
  return {
    setId: out.setId,
    version: out.version,
    ...(out.source ? { source: out.source } : {}),
    ...(out.reportDir ? { reportDir: out.reportDir } : {}),
  };
}
