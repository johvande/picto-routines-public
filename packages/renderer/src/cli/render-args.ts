// Arguments of `pnpm render <routine.json> [--out <file.pdf>] [--rebind] [--profile <name>]
// [--symbol-source <dir>]`.
import { basename } from 'node:path';

export interface RenderArgs {
  routine: string;
  out: string;
  /** Point set and photo steps at the profile's enabled set by concept ID. */
  rebind: boolean;
  /** Profile in config/symbol-sets.json whose set is used; the CLI defaults to `development`. */
  profile?: string;
  /** Local bundle directory of the profile's set, for sets with no bundle in the repo. */
  symbolSource?: string;
}

const USAGE =
  'usage: pnpm render <routine.json> [--out <file.pdf>] [--rebind] [--profile <name>] [--symbol-source <dir>]';

export function parseRenderArgs(argv: readonly string[]): RenderArgs {
  let routine: string | undefined;
  let out: string | undefined;
  let profile: string | undefined;
  let symbolSource: string | undefined;
  let rebind = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--rebind') rebind = true;
    else if (arg === '--out') {
      out = argv[++i];
      if (out === undefined) throw new Error(`--out needs a file name; ${USAGE}`);
    } else if (arg === '--profile') {
      profile = argv[++i];
      if (profile === undefined) throw new Error(`--profile needs a name; ${USAGE}`);
    } else if (arg === '--symbol-source') {
      symbolSource = argv[++i];
      if (symbolSource === undefined)
        throw new Error(`--symbol-source needs a directory; ${USAGE}`);
    } else if (arg?.startsWith('--')) throw new Error(`unknown option ${arg}; ${USAGE}`);
    else if (routine === undefined) routine = arg;
    else throw new Error(USAGE);
  }
  if (routine === undefined) throw new Error(USAGE);
  return {
    routine,
    out: out ?? `${basename(routine).replace(/(\.routine)?\.json$/u, '')}.pdf`,
    rebind,
    ...(profile === undefined ? {} : { profile }),
    ...(symbolSource === undefined ? {} : { symbolSource }),
  };
}
