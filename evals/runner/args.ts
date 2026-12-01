// Arguments of `pnpm eval` (docs/evals.md section 5). Only the retrieval suite exists yet
// (S-09); every other suite, and `--all`, still prints the S-31 placeholder message.

export const EVAL_NOT_IMPLEMENTED = 'eval: not implemented yet (story S-31)';

export type EmbedderChoice = 'fake' | 'self-hosted';

export type EvalArgs =
  | { kind: 'not-implemented' }
  | { kind: 'retrieval'; locale: string; embedder: EmbedderChoice; report: string | undefined };

export function parseEvalArgs(input: readonly string[]): EvalArgs {
  // `pnpm eval -- --suite ...` passes the separator through.
  const argv = input[0] === '--' ? input.slice(1) : input;
  const suiteAt = argv.indexOf('--suite');
  const suite = suiteAt === -1 ? undefined : argv[suiteAt + 1];
  if (suite !== 'retrieval' || argv.includes('--all')) return { kind: 'not-implemented' };

  const args: Extract<EvalArgs, { kind: 'retrieval' }> = {
    kind: 'retrieval',
    locale: 'nl-BE',
    embedder: 'fake',
    report: undefined,
  };
  for (let i = 0; i < argv.length; i += 2) {
    const option = argv[i] ?? '';
    const value = argv[i + 1];
    if (!['--suite', '--locale', '--embedder', '--report'].includes(option)) {
      throw new Error(`Unknown option ${option}`);
    }
    if (value === undefined || value.startsWith('--')) throw new Error(`${option} needs a value`);
    if (option === '--locale') args.locale = value;
    if (option === '--report') args.report = value;
    if (option === '--embedder') {
      if (value !== 'fake' && value !== 'self-hosted') {
        throw new Error('--embedder must be fake or self-hosted');
      }
      args.embedder = value;
    }
  }
  return args;
}
