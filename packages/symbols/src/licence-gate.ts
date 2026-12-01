import type { SymbolRepository } from './repository.js';
import type { EnabledSet, SymbolSetProfile } from './symbol-sets-config.js';

// Licence gate (PIC-07, PIC-08, symbol-set-spec section 4): a release must not ship a set
// whose commercial use is not cleared. Checks the set row and every symbol record, since
// each record carries its own licence.

export type LicenceProblem =
  | (EnabledSet & { reason: 'not-cleared' | 'not-imported' })
  | (EnabledSet & { reason: 'symbols-not-cleared'; count: number })
  | { reason: 'no-enabled-set' };

export interface LicenceCheckResult {
  /** False only in a release profile with at least one problem. */
  ok: boolean;
  release: boolean;
  problems: LicenceProblem[];
}

export async function checkLicences(
  repo: SymbolRepository,
  profile: SymbolSetProfile,
): Promise<LicenceCheckResult> {
  const problems: LicenceProblem[] = [];
  // A release without a cleared set cannot print anything, so it fails closed.
  if (profile.release && profile.enabledSets.length === 0)
    problems.push({ reason: 'no-enabled-set' });
  for (const { setId, setVersion } of profile.enabledSets) {
    const set = await repo.findSet(setId, setVersion);
    if (!set) {
      problems.push({ setId, setVersion, reason: 'not-imported' });
    } else if (!set.info.licence.commercialUseCleared) {
      problems.push({ setId, setVersion, reason: 'not-cleared' });
    } else {
      const records = await repo.listSymbols(setId, setVersion);
      const count = records.filter((r) => !r.licence.commercialUseCleared).length;
      if (count > 0) problems.push({ setId, setVersion, reason: 'symbols-not-cleared', count });
    }
  }
  return { ok: !profile.release || problems.length === 0, release: profile.release, problems };
}

/** IDs and reason codes only, safe for CI logs. */
export function formatLicenceProblem(problem: LicenceProblem): string {
  switch (problem.reason) {
    case 'no-enabled-set':
      return 'no symbol set is enabled in this profile';
    case 'not-imported':
      return `${problem.setId} ${problem.setVersion}: enabled but not imported`;
    case 'not-cleared':
      return `${problem.setId} ${problem.setVersion}: commercialUseCleared is false`;
    case 'symbols-not-cleared':
      return `${problem.setId} ${problem.setVersion}: ${problem.count} symbol records have commercialUseCleared false`;
  }
}
