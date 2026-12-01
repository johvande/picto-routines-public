// S-26 acceptance: photos are never sent to an LLM (architecture.md section 5: photos go to
// the private bucket and the renderer only), nor to STT. Two checks:
// 1. Behaviour: the whole photo flow through the API (upload, list, signed file, set-photo,
//    read, preview, delete) with spy LLM draft and STT ports; neither is called, and a draft
//    or transcription made on a routine with a photo step carries no photo bytes or ID.
// 2. Imports: no photo code imports the LLM or STT code, and no LLM or STT code imports the
//    photo code, so no later change can hand a photo over without changing these files.
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import type { DraftInputPort, RoutinePreviewPort } from '../routines/index.js';
import type { TranscriptionInputPort } from '../stt/routes.js';
import { createFakeAuthService, type AuthUser } from './auth-service.js';
import { memoryAccountsDatabase } from './better-auth.js';
import { CHILD_CONSENT_WORDING_VERSION, childProfileStore } from './children.js';
import { memoryPhotoFiles } from './photo-files.js';
import { createPhotoService } from './photo-service.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import { routineVersionStore } from './routine-versions.js';
import { testPng } from './test-support/photos.js';

const PUBLIC_URL = 'http://localhost:5173';
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};
const headers = { origin: PUBLIC_URL };
// A marker in the pixels, so any copy of the photo bytes can be found in what a port got.
const PHOTO = testPng(40, 40);

async function setup() {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const child = await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
  await children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  const versions = routineVersionStore(database);
  const files = memoryPhotoFiles();
  const photos = createPhotoService({
    children,
    metadata: photoMetadataStore(database),
    files,
    signer: createPhotoUrlSigner('a-test-secret-that-is-long-enough-1234'),
    log: () => undefined,
  });
  const service = createFakeAuthService(parent);
  const llmCalls: DraftInputPort[] = [];
  const sttCalls: TranscriptionInputPort[] = [];
  const previewed: Record<string, unknown>[] = [];
  const routineId = crypto.randomUUID();
  const preview: RoutinePreviewPort = {
    preview: async (doc) => {
      previewed.push(doc);
      return { pageCount: 1, pages: [new Uint8Array([1])], warnings: [] };
    },
  };
  const app = buildApp({
    routines: {
      service,
      children,
      publicUrl: PUBLIC_URL,
      textLocale: () => true,
      drafts: {
        create: async (input) => {
          llmCalls.push(input);
          return {
            routine: {
              schemaVersion: '1.0.0',
              id: crypto.randomUUID(),
              childId: child.id,
              title: 'Ochtend',
              locale: 'nl-BE',
              steps: [
                {
                  id: 's1',
                  conceptId: 'daily.get-up',
                  label: 'Opstaan',
                  symbol: { kind: 'unresolved' },
                },
              ],
            } as never,
            labelFlags: [],
          };
        },
      },
      symbolViews: { describe: async () => [] },
      memory: { check: async () => undefined, remember: async () => undefined },
      symbolUse: { usable: async () => true },
      versions,
      preview,
      photos,
    },
    stt: {
      service,
      publicUrl: PUBLIC_URL,
      voiceLocale: () => true,
      vocabulary: async () => ({ nicknames: [], localWords: [] }),
      pipeline: {
        transcribe: async (input) => {
          sttCalls.push(input);
          return {
            text: 'opstaan',
            rawText: 'opstaan',
            corrected: false,
            language: 'nl',
            languageHint: null,
            durationSeconds: 1,
          };
        },
      },
    },
    photos: { service, children, photos, publicUrl: PUBLIC_URL },
  });
  await versions.create(
    { accountId: parent.id, childId: child.id, routineId },
    {
      schemaVersion: '1.0.0',
      id: routineId,
      childId: child.id,
      title: 'Ochtend',
      locale: 'nl-BE',
      steps: [
        { id: 's1', conceptId: 'transport.bike', label: 'Fietsen', symbol: { kind: 'unresolved' } },
      ],
      layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
    },
  );
  return { app, child, routineId, llmCalls, sttCalls, previewed };
}

/** True when `value`, serialised, holds the photo bytes or the photo ID. */
function carries(value: unknown, photoId: string): boolean {
  const seen = (v: unknown): boolean => {
    if (v instanceof Uint8Array) return Buffer.from(v).includes(PHOTO.subarray(16, 48));
    if (typeof v === 'string') return v.includes(photoId);
    if (Array.isArray(v)) return v.some(seen);
    if (v && typeof v === 'object') return Object.values(v).some(seen);
    return false;
  };
  return seen(value);
}

describe('photos never reach an LLM or STT port (S-26)', () => {
  it('has a detector that finds the photo bytes and the photo ID', () => {
    expect(carries({ audio: new Uint8Array(PHOTO) }, 'x')).toBe(true);
    expect(carries({ text: 'see photo p-123' }, 'p-123')).toBe(true);
    expect(carries({ text: 'opstaan', audio: new Uint8Array([1, 2]) }, 'p-123')).toBe(false);
  });

  it('runs the whole photo flow without calling the LLM or STT port', async () => {
    const { app, child, routineId, llmCalls, sttCalls, previewed } = await setup();
    const photosUrl = `/v1/children/${child.id}/photos`;
    const routineUrl = `/v1/children/${child.id}/routines/${routineId}`;

    const upload = await app.inject({
      method: 'POST',
      url: photosUrl,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: PHOTO,
    });
    expect(upload.statusCode).toBe(201);
    const { photo } = upload.json<{ photo: { id: string; url: string } }>();
    expect((await app.inject({ method: 'GET', url: photosUrl })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: photo.url })).statusCode).toBe(200);
    const edit = await app.inject({
      method: 'POST',
      url: `${routineUrl}/versions`,
      headers,
      payload: { baseVersion: 1, edit: { op: 'set-photo', stepId: 's1', photoId: photo.id } },
    });
    expect(edit.statusCode).toBe(201);
    expect((await app.inject({ method: 'GET', url: routineUrl })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: `${routineUrl}/preview?version=2` })).statusCode,
    ).toBe(200);
    // The renderer gets the document with the photo's ID only; it reads the bytes itself.
    expect(carries(previewed, photo.id)).toBe(true);
    expect(JSON.stringify(previewed)).not.toContain(PHOTO.subarray(16, 48).toString('base64'));

    const del = await app.inject({ method: 'DELETE', url: `${photosUrl}/${photo.id}`, headers });
    expect(del.statusCode).toBe(204);

    expect(llmCalls).toEqual([]);
    expect(sttCalls).toEqual([]);
  });

  it('sends no photo to the LLM or STT port when they are used next to a photo step', async () => {
    const { app, child, routineId, llmCalls, sttCalls } = await setup();
    const upload = await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/photos`,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: PHOTO,
    });
    const photoId = upload.json<{ photo: { id: string } }>().photo.id;
    await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines/${routineId}/versions`,
      headers,
      payload: { baseVersion: 1, edit: { op: 'set-photo', stepId: 's1', photoId } },
    });

    const draft = await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines/drafts`,
      headers,
      payload: { text: 'opstaan, fietsen' },
    });
    expect(draft.statusCode).toBe(200);
    const voice = await app.inject({
      method: 'POST',
      url: '/v1/stt/transcriptions',
      headers: { ...headers, 'content-type': 'audio/webm' },
      payload: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
    });
    expect(voice.statusCode).toBe(200);

    expect(llmCalls).toHaveLength(1);
    expect(sttCalls).toHaveLength(1);
    expect(carries(llmCalls, photoId)).toBe(false);
    expect(carries(sttCalls, photoId)).toBe(false);
  });
});

// Imports ----------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..', '..', '..');

async function sourceFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') out.push(...(await sourceFiles(path)));
    } else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

const importsOf = async (path: string) =>
  [...(await readFile(path, 'utf8')).matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
    (m) => m[1] ?? '',
  );

describe('photo code and model code stay apart (S-26)', () => {
  it('photo code imports no LLM or STT code', async () => {
    const photoFiles = (await sourceFiles(here)).filter((f) =>
      /\/(photo-[a-z-]+|photos|s3-photo-store)\.ts$/.test(f),
    );
    expect(photoFiles.length).toBeGreaterThanOrEqual(6);
    for (const file of photoFiles) {
      for (const spec of await importsOf(file)) {
        expect(spec, relative(repo, file)).not.toMatch(/llm|stt|@picto\/(llm|stt|retrieval)/);
      }
    }
  });

  it('LLM and STT code imports no photo code', async () => {
    const dirs = [
      join(repo, 'packages', 'llm', 'src'),
      join(repo, 'packages', 'stt', 'src'),
      join(repo, 'apps', 'api', 'src', 'modules', 'llm'),
      join(repo, 'apps', 'api', 'src', 'modules', 'stt'),
    ];
    for (const dir of dirs) {
      for (const file of await sourceFiles(dir)) {
        for (const spec of await importsOf(file)) {
          expect(spec, relative(repo, file)).not.toMatch(/photo/i);
        }
      }
    }
  });
});
