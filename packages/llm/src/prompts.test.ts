import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSchemaValidator } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import {
  ACTIVE_PROMPTS,
  PROMPT_IDS,
  PROMPTS_DIR,
  PromptError,
  hashPromptVersion,
  loadPrompt,
  type PromptId,
} from './prompts.js';
import { loadMvpVocabulary } from './testing/vocabulary.js';

// LLM-06 and harness spec section 3: prompts live in packages/llm/prompts/<id>/<semver>/
// and any change to a released prompt needs a new version (OPS-05).

const PROVENANCE_PROMPT_ID = /^[a-z0-9-]+@[0-9]+\.[0-9]+\.[0-9]+$/;

async function versionDirs(): Promise<string[]> {
  const refs: string[] = [];
  for (const id of await readdir(PROMPTS_DIR, { withFileTypes: true })) {
    if (!id.isDirectory() || id.name.startsWith('.')) continue;
    for (const version of await readdir(join(PROMPTS_DIR, id.name), { withFileTypes: true })) {
      if (version.isDirectory() && !version.name.startsWith('.')) {
        refs.push(`${id.name}@${version.name}`);
      }
    }
  }
  return refs.sort();
}

describe('prompt files', () => {
  it.each(PROMPT_IDS)('%s loads at its active version with a provenance-safe ref', async (id) => {
    const prompt = await loadPrompt(id);
    expect(prompt.ref).toBe(`${id}@${ACTIVE_PROMPTS[id]}`);
    expect(prompt.ref).toMatch(PROVENANCE_PROMPT_ID);
    expect(prompt.system.length).toBeGreaterThan(100);
    expect(prompt.maxTokens(1)).toBeGreaterThan(0);
    expect(prompt.schema['type']).toBe('object');
  });

  it.each(PROMPT_IDS)('%s examples validate against its own output schema', async (id) => {
    const prompt = await loadPrompt(id);
    const examples = prompt.examplesFor('nl-BE');
    expect(examples.length).toBeGreaterThan(0);
    const validate = createSchemaValidator(prompt.schema);
    for (const example of examples) expect(validate(example.output)).toMatchObject({ ok: true });
  });

  it('allows only null in parse-steps notes, so no model free text is cached (DM-04)', async () => {
    const prompt = await loadPrompt('parse-steps');
    const validate = createSchemaValidator(prompt.schema);
    const output = (notes: unknown) => ({
      steps: [{ intent: 'get up', conceptHint: null, source: 'opstaan', time: null, notes }],
      partOfDay: 'morning',
      layoutSuggestion: null,
    });
    expect(validate(output(null))).toMatchObject({ ok: true });
    for (const notes of ['', 'calm voice', 0, false]) {
      expect(validate(output(notes))).toMatchObject({ ok: false });
    }
  });

  it('gives localise-labels room for 40 labels and a title of 80 characters', async () => {
    const prompt = await loadPrompt('localise-labels');
    // Worst case 2 tokens per character, plus quotes and separators.
    expect(prompt.maxTokens(41)).toBeGreaterThanOrEqual(41 * (80 * 2 + 4));
    expect(prompt.maxTokens(3)).toBeLessThan(prompt.maxTokens(41));
  });

  it('uses only concepts from the closed vocabulary in parse-steps examples', async () => {
    const ids = new Set((await loadMvpVocabulary()).concepts.map((c) => c.id));
    const prompt = await loadPrompt('parse-steps');
    for (const example of prompt.examplesFor('nl-BE')) {
      const steps = (example.output as { steps: { conceptHint: string | null }[] }).steps;
      for (const step of steps)
        if (step.conceptHint !== null) expect(ids).toContain(step.conceptHint);
    }
  });

  it('gives no examples for a locale without an example file', async () => {
    const prompt = await loadPrompt('parse-steps');
    expect(prompt.examplesFor('sl-SI')).toEqual([]);
  });

  it('refuses an unknown prompt ID or version', async () => {
    await expect(loadPrompt('nope' as PromptId)).rejects.toThrow(/unknown prompt/);
    await expect(loadPrompt('parse-steps', '9.9.9')).rejects.toThrow(/parse-steps@9.9.9/);
  });

  it('uses parse-steps 1.1.0, with the localised concept list and a required source', async () => {
    const prompt = await loadPrompt('parse-steps');
    expect(prompt.ref).toBe('parse-steps@1.1.0');
    expect(prompt.system).toContain('{{CONCEPTS_LOCALISED}}');
    expect(prompt.system).not.toContain('{{CONCEPTS}}');
    const validate = createSchemaValidator(prompt.schema);
    const output = (step: Record<string, unknown>) => ({
      steps: [{ intent: 'get up', conceptHint: null, time: null, notes: null, ...step }],
      partOfDay: 'morning',
      layoutSuggestion: null,
    });
    expect(validate(output({ source: 'opstaan' }))).toMatchObject({ ok: true });
    for (const source of [undefined, '', ' ', 'x'.repeat(201)]) {
      expect(validate(output(source === undefined ? {} : { source }))).toMatchObject({
        ok: false,
      });
    }
  });

  it('keeps parse-steps 1.0.0 loadable with its English-only concept list', async () => {
    const prompt = await loadPrompt('parse-steps', '1.0.0');
    expect(prompt.ref).toBe('parse-steps@1.0.0');
    expect(prompt.system).toContain('{{CONCEPTS}}');
    expect(prompt.render({ concepts: 'a.b = A', concepts_localised: 'X' })).not.toContain('X');
  });

  it('keeps localise-labels at 1.0.0', () => {
    expect(ACTIVE_PROMPTS['localise-labels']).toBe('1.0.0');
  });

  it('never has a placeholder left for the concept list after loading', async () => {
    const prompt = await loadPrompt('parse-steps');
    expect(prompt.render({ concepts_localised: 'a.b = A' })).not.toContain('{{');
  });
});

describe('prompt files on disk', () => {
  async function copyOfParseSteps(): Promise<{ root: string; version: string }> {
    const root = await mkdtemp(join(tmpdir(), 'picto-prompts-'));
    const version = join(root, 'parse-steps', '1.0.0');
    await cp(join(PROMPTS_DIR, 'parse-steps', '1.0.0'), version, { recursive: true });
    return { root, version };
  }

  it('ignores dotfiles such as .DS_Store in the loader and the hash', async () => {
    const { root, version } = await copyOfParseSteps();
    try {
      const clean = await hashPromptVersion(version);
      await writeFile(join(version, '.DS_Store'), 'x');
      await writeFile(join(version, 'examples', '.DS_Store'), 'x');
      expect(await hashPromptVersion(version)).toBe(clean);
      await expect(loadPrompt('parse-steps', '1.0.0', root)).resolves.toMatchObject({
        ref: 'parse-steps@1.0.0',
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports a broken example file without quoting its content', async () => {
    const { root, version } = await copyOfParseSteps();
    try {
      await writeFile(join(version, 'examples', 'nl-BE.jsonl'), '{"input": SENTINEL-PROMPT');
      const error = await loadPrompt('parse-steps', '1.0.0', root).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PromptError);
      expect(String((error as Error).message)).toMatch(/not valid JSON/);
      expect(String((error as Error).message)).not.toContain('SENTINEL');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('prompt versions lock (OPS-05)', () => {
  it('lists every prompt version folder, and nothing else', async () => {
    const lock = JSON.parse(await readFile(join(PROMPTS_DIR, 'versions.lock.json'), 'utf8')) as {
      versions: Record<string, string>;
    };
    expect(Object.keys(lock.versions).sort()).toEqual(await versionDirs());
  });

  it('matches the hash of every released prompt version (bump the version on any change)', async () => {
    const lock = JSON.parse(await readFile(join(PROMPTS_DIR, 'versions.lock.json'), 'utf8')) as {
      versions: Record<string, string>;
    };
    for (const [ref, hash] of Object.entries(lock.versions)) {
      const [id = '', version = ''] = ref.split('@');
      expect({ ref, hash: await hashPromptVersion(join(PROMPTS_DIR, id, version)) }).toEqual({
        ref,
        hash,
      });
    }
  });
});
