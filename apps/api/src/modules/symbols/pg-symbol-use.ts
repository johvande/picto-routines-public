import type { SymbolSetProfile } from './enabled-sets.js';
import type { CreditsQuery } from './pg-credits.js';
import type { PickerSymbolRef } from './picker.js';

// Whether a picture a parent chose may go on a card or into child memory (S-23 review,
// ADR-0084): the routine edit route asks this before it stores a `swap` or an `add`, and the
// pick route before it remembers a pick, so a hand-made request cannot put a picture of a set
// the picker does not offer into a routine or child memory. The set and version must be
// enabled in the deployment profile (the same list as the picker). In a release profile the
// set row and the symbol record must also be cleared for commercial use, the two checks of the
// licence gate in @picto/symbols (PIC-07, PIC-08). Reads the symbols module's own tables; IDs
// only, no user data, nothing logged.

const CLEARED = `
  SELECT 1 AS ok
    FROM symbol_sets ss
    JOIN symbols s ON s.set_id = ss.set_id AND s.set_version = ss.set_version
   WHERE ss.set_id = $1 AND ss.set_version = $2 AND s.symbol_id = $3
     AND ss.commercial_use_cleared
     AND s.record -> 'licence' -> 'commercialUseCleared' = 'true'::jsonb`;

export interface SymbolUseCheck {
  usable(ref: PickerSymbolRef): Promise<boolean>;
}

export function createPgSymbolUseCheck(
  query: CreditsQuery,
  profile: SymbolSetProfile,
): SymbolUseCheck {
  return {
    async usable(ref) {
      const enabled = profile.enabledSets.some(
        (s) => s.setId === ref.setId && s.setVersion === ref.setVersion,
      );
      if (!enabled) return false;
      if (!profile.release) return true;
      const rows = await query(CLEARED, [ref.setId, ref.setVersion, ref.symbolId]);
      return rows.length > 0;
    },
  };
}
