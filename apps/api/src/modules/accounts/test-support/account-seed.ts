// One parent with everything an account can hold (S-33): two children with consents, symbol
// choices and an account default, a routine with two versions and a snapshot name, a photo,
// a stored PDF and an opt-in record. Used by the export and deletion tests for both stores.
import { randomUUID } from 'node:crypto';
import type { AccountsStore } from '../account-data.js';
import { CHILD_CONSENT_WORDING_VERSION, childProfileStore } from '../children.js';
import { optInStore, OPT_IN_WORDING_VERSIONS } from '../opt-ins.js';
import type { PhotoService } from '../photo-service.js';
import type { RoutinePdfService } from '../pdf-service.js';
import { routineVersionStore } from '../routine-versions.js';
import { symbolChoiceStore } from '../symbol-choices.js';
import { testPng } from './photos.js';

export const SEED_PDF = new TextEncoder().encode('%PDF-1.7\nseed\n%%EOF');

export const routineDoc = (routineId: string, childId: string, label: string) => ({
  schemaVersion: '1.1.0',
  id: routineId,
  childId,
  title: 'Ochtend',
  locale: 'nl-BE',
  steps: [{ id: 's1', conceptId: 'daily.get-up', label, symbol: { kind: 'unresolved' } }],
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
});

export interface SeededAccount {
  accountId: string;
  childIds: string[];
  routineId: string;
  photoId: string;
  pdfId: string;
}

/** Seeds the parent's data; the user row and login rows are the caller's (store specific). */
export async function seedAccountData(
  database: AccountsStore,
  accountId: string,
  services: { photos: PhotoService; pdfs: RoutinePdfService },
): Promise<SeededAccount> {
  const children = childProfileStore(database);
  const lukas = await children.create(accountId, { nickname: 'Lukas', ageBand: '6-8' });
  const mira = await children.create(accountId, { nickname: 'Mira', ageBand: null });
  for (const child of [lukas, mira]) {
    await children.recordConsent(accountId, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  }
  const key = { accountId, childId: lukas.id };
  const routineId = randomUUID();
  const versions = routineVersionStore(database);
  await versions.create({ ...key, routineId }, routineDoc(routineId, lukas.id, 'Opstaan'));
  await versions.append({ ...key, routineId }, 1, routineDoc(routineId, lukas.id, 'Wakker'));
  await versions.setName({ ...key, routineId }, 1, 'schooldagen');
  const choices = symbolChoiceStore(database);
  await choices.saveChildChoiceAndAccountDefault({
    ...key,
    conceptId: 'daily.get-up',
    setId: 'own-set',
    symbolId: 'sym-1',
  });
  const uploaded = await services.photos.upload(key, testPng(), 'image/png');
  if (!('photo' in uploaded)) throw new Error('seed: photo refused');
  const { pdf } = await services.pdfs.save(key, {
    routineId,
    version: 2,
    pdf: SEED_PDF,
    pageCount: 1,
  });
  await optInStore(database).record(accountId, {
    optIn: 'model-improvement',
    granted: true,
    wordingVersion: OPT_IN_WORDING_VERSIONS['model-improvement'],
    locale: 'nl',
    revision: 0,
  });
  return {
    accountId,
    childIds: [lukas.id, mira.id],
    routineId,
    photoId: uploaded.photo.id,
    pdfId: pdf.id,
  };
}
