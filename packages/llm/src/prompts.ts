import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

// Versioned prompt files (LLM-06, llm-harness-spec section 3):
// packages/llm/prompts/<promptId>/<semver>/ with system.md, examples/<locale>.jsonl and
// output.schema.json. A routine stores `<promptId>@<semver>` as provenance.promptId. Any
// change to a released version's files needs a new version folder; versions.lock.json and
// prompts.test.ts enforce that (OPS-05). Prompt text is never logged or put in errors.

export const PROMPTS_DIR = join(import.meta.dirname, '..', 'prompts');

/**
 * S-12 ships the first two, S-30 `edit-patch` (LLM-08); `stt-postcorrect` and `label-check`
 * come later.
 */
export const PROMPT_IDS = ['parse-steps', 'localise-labels', 'edit-patch'] as const;
export type PromptId = (typeof PROMPT_IDS)[number];

/**
 * The version each stage uses. Bumping one is a prompt change (OPS-05: eval pass and ADR).
 * parse-steps 1.1.0 (S12-1): local concept words and `source`; its eval run is pending (S-31).
 */
export const ACTIVE_PROMPTS: Readonly<Record<PromptId, string>> = {
  'parse-steps': '1.1.0',
  'localise-labels': '1.0.0',
  // 1.1.0 (2 Nov 2026, Johan): moves and adds name a `place` in the parent's words and code
  // works out afterStepId (edit-placement.ts). Seed edit eval: evals/edit/nl-BE; thresholds
  // are signed in S-31 (S30-2).
  'edit-patch': '1.1.0',
};

/**
 * Output budget per prompt, so no adapter default applies (S13-2). Claude's values: `fixed`
 * plus `perItem` for each output string. A localise-labels item is one label or the title:
 * 80 characters at a worst case of 2 tokens per character (diacritics, Greek, Cyrillic),
 * plus 8 for quotes and separators. 40 labels and a title get 64 + 41 * 168 = 6952.
 */
const MAX_TOKENS: Readonly<Record<PromptId, { fixed: number; perItem: number }>> = {
  'parse-steps': { fixed: 2048, perItem: 0 },
  'localise-labels': { fixed: 64, perItem: 80 * 2 + 8 },
  // At most 20 ops (routine-patch.schema.json); an add with an 80-character label at 2 tokens
  // per character plus keys and IDs stays under 256 tokens, so 20 * 256 = 5120 (Claude's value).
  'edit-patch': { fixed: 5120, perItem: 0 },
};

export interface PromptExample {
  input: unknown;
  output: unknown;
}

export interface LoadedPrompt {
  id: PromptId;
  version: string;
  /** `<promptId>@<semver>`, the value for provenance.promptId and the cache key. */
  ref: string;
  /** Raw system.md, placeholders such as `{{CONCEPTS_LOCALISED}}` still in it. */
  system: string;
  /** output.schema.json as committed. */
  schema: Record<string, unknown>;
  /**
   * Output budget for a request with `items` output strings (localise-labels: labels plus
   * title). parse-steps has a fixed budget and ignores `items`.
   */
  maxTokens(items: number): number;
  /** Few-shot examples for the exact locale; none when that locale has no file. */
  examplesFor(locale: string): PromptExample[];
  /** system.md with every `{{NAME}}` replaced; throws if one is left. */
  render(values: Record<string, string>): string;
}

export class PromptError extends Error {
  override name = 'PromptError';
}

const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const LOCALE_FILE = /^([a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?)\.jsonl$/;

/** Hidden files (for example a Finder `.DS_Store`) are never part of a prompt version. */
const isHidden = (name: string) => name.startsWith('.');

/** JSON.parse quotes the source in its message; this error names the file only. */
function parseJson(text: string, ref: string, file: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new PromptError(`${ref}: ${file} is not valid JSON`);
  }
}

function parseExamples(text: string, ref: string, file: string): PromptExample[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, i) => {
      const parsed = parseJson(line, ref, `${file} line ${i + 1}`);
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('input' in parsed) ||
        !('output' in parsed)
      ) {
        throw new PromptError(`${ref}: ${file} line ${i + 1} needs input and output`);
      }
      return { input: parsed.input, output: parsed.output };
    });
}

export async function loadPrompt(
  id: PromptId,
  version?: string,
  dir: string = PROMPTS_DIR,
): Promise<LoadedPrompt> {
  if (!(PROMPT_IDS as readonly string[]).includes(id)) throw new PromptError('unknown prompt ID');
  const v = version ?? ACTIVE_PROMPTS[id];
  const ref = `${id}@${v}`;
  if (!SEMVER.test(v)) throw new PromptError(`${ref}: version is not semver`);
  const base = join(dir, id, v);

  let system: string;
  let schemaText: string;
  try {
    system = (await readFile(join(base, 'system.md'), 'utf8')).normalize('NFC');
    schemaText = await readFile(join(base, 'output.schema.json'), 'utf8');
  } catch {
    throw new PromptError(`${ref}: prompt files not found`);
  }
  const schema = parseJson(schemaText, ref, 'output.schema.json') as Record<string, unknown>;

  const examples = new Map<string, PromptExample[]>();
  const exampleDir = join(base, 'examples');
  const files = await readdir(exampleDir).catch(() => [] as string[]);
  for (const file of files.filter((name) => !isHidden(name))) {
    const match = LOCALE_FILE.exec(file);
    if (!match?.[1]) throw new PromptError(`${ref}: unexpected example file name`);
    examples.set(
      match[1],
      parseExamples(await readFile(join(exampleDir, file), 'utf8'), ref, file),
    );
  }

  return {
    id,
    version: v,
    ref,
    system,
    schema,
    maxTokens: (items) => MAX_TOKENS[id].fixed + MAX_TOKENS[id].perItem * items,
    examplesFor: (locale) => examples.get(locale) ?? [],
    render(values) {
      const out = system.replace(/\{\{([A-Z_]+)\}\}/g, (whole, name: string) => {
        const value = values[name.toLowerCase()];
        return value ?? whole;
      });
      if (/\{\{[A-Z_]+\}\}/.test(out)) throw new PromptError(`${ref}: unfilled placeholder`);
      return out;
    },
  };
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (isHidden(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(path)));
    else out.push(path);
  }
  return out;
}

/**
 * SHA-256 over every non-hidden file of one prompt version: relative path (with `/`) and
 * bytes.
 */
export async function hashPromptVersion(versionDir: string): Promise<string> {
  const hash = createHash('sha256');
  const files = (await listFiles(versionDir))
    .map((path) => ({ path, rel: relative(versionDir, path).split(sep).join('/') }))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const file of files) {
    hash
      .update(file.rel)
      .update('\0')
      .update(await readFile(file.path))
      .update('\0');
  }
  return hash.digest('hex');
}
