import type { PatchOp } from './edit-patch.js';

// A patch may set, change or clear a step's time only when the parent's instruction says a
// time (edit-patch@1.1.0 rule). The 2 Nov 2026 seed eval showed the dev model adding times
// to moves ("Zet huiswerk als eerste" answered `time: 16:00`), so code enforces the rule for
// the locales it has time words for. Other locales keep every time the model gives.

// Numbers alone are not times ("op plaats 2"). A number is a time with a separator or a
// time word, glued or not ("16:30", "16.30", "17u30", "8u15", "17h30", "7 uur"), or after
// "om" ("om 7"). Number words count after om, rond, tegen or vanaf ("rond vijf", "rond
// vieren"); a bare digit after those prepositions too ("rond 17"). "een" is not a time
// word: "om een uur" already matches `uur`, and "om een plaats" must not.
const NL_HOURS =
  'twee(?:ën)?|drie(?:ën)?|vier(?:en)?|vijf|vijven|zes(?:sen)?|zeven(?:en)?|acht(?:en)?|negen(?:en)?|tien(?:en)?|elf|elven|twaalf|twaalven';
const TIME_WORDS: Readonly<Record<string, RegExp>> = {
  nl: new RegExp(
    [
      String.raw`\b\d{1,2}[:.]\d{2}\b`,
      String.raw`\b\d{1,2} ?(?:u|uur|h)(?:\d{2})?\b`,
      String.raw`\bom \d`,
      String.raw`\b(?:uur|half|kwart|kwartier|tijd|tijdstip)\b`,
      String.raw`\bom (?:${NL_HOURS})\b`,
      String.raw`\b(?:rond|tegen|vanaf) (?:${NL_HOURS}|\d{1,2})\b`,
    ].join('|'),
    'iu',
  ),
  en: /\d{1,2}[:.]\d{2}|\d{1,2} ?(am|pm|o'clock)\b|\bat \d|\b(o'clock|half past|quarter|time|noon|midnight)\b|\bat (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/iu,
};

/** Whether the instruction says a time; true for a locale without time words. */
export function mentionsTime(instruction: string, locale: string): boolean {
  const words = TIME_WORDS[locale.split('-')[0]?.toLowerCase() ?? ''];
  return words === undefined || words.test(instruction);
}

/** The ops without times the instruction did not ask for; an update left empty is dropped. */
export function dropUnaskedTimes(
  locale: string,
  instruction: string,
  ops: readonly PatchOp[],
): PatchOp[] {
  if (mentionsTime(instruction, locale)) return [...ops];
  return ops.flatMap((op): PatchOp[] => {
    if (op.op === 'add' && op.step.time !== undefined) {
      const step = { ...op.step };
      delete step.time;
      return [{ ...op, step }];
    }
    if (op.op === 'update' && 'time' in op.fields) {
      const fields = { ...op.fields };
      delete fields.time;
      return Object.keys(fields).length === 0 ? [] : [{ ...op, fields }];
    }
    return [op];
  });
}
