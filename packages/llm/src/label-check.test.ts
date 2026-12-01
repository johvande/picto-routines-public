import { describe, expect, it } from 'vitest';
import { checkLabels, LABEL_TERMS, type LabelTerms } from './label-check.js';

// LLM-09 (ADR-0019): free-text labels pass a light check; a flagged label needs the parent's
// confirmation before printing. Flags carry codes and step IDs only, never the label.

const terms: LabelTerms = {
  blocked: { '*': ['fuck'], nl: ['kut'] },
  clinical: { '*': ['autisme', 'adhd'] },
};
const steps = (...labels: string[]) => labels.map((label, i) => ({ id: `s${i + 1}`, label }));
const check = (labels: string[], locale = 'nl-BE', title = 'Ochtend') =>
  checkLabels({ locale, title, steps: steps(...labels) }, terms);

describe('light label check', () => {
  it('passes the Lukas morning labels', () => {
    const labels = [
      'Opstaan',
      'Plassen',
      'Aankleden',
      'Ontbijt',
      'Tanden poetsen',
      'Jas aan',
      'Fiets naar school',
    ];
    expect(check(labels)).toEqual([]);
  });

  it('passes Greek and Bulgarian labels (I18N-03)', () => {
    expect(check(['Βούρτσισμα δοντιών'], 'el-GR', 'Πρωί')).toEqual([]);
    expect(check(['Миене на зъбите'], 'bg-BG', 'Сутрин')).toEqual([]);
  });

  it('flags a blank label', () => {
    expect(check(['Opstaan', ' \t'])).toEqual([{ target: 'step', stepId: 's2', code: 'blank' }]);
  });

  it.each([
    ['zero-width space', 'Tanden\u200Bpoetsen'],
    ['right-to-left override', 'Tanden \u202Epoetsen'],
    ['control character', 'Tanden\u0007poetsen'],
  ])('flags a %s as an invisible character', (_name, label) => {
    expect(check([label])).toEqual([{ target: 'step', stepId: 's1', code: 'invisible-character' }]);
  });

  it.each([['https://example.org'], ['zie www.example.be'], ['mail ouder@example.be']])(
    'flags a link or e-mail address: %s',
    (label) => {
      expect(check([label])).toEqual([{ target: 'step', stepId: 's1', code: 'link-or-email' }]);
    },
  );

  it('flags a blocked term as a whole word, in any letter case', () => {
    expect(check(['KUT school'])).toEqual([{ target: 'step', stepId: 's1', code: 'blocked-term' }]);
    expect(check(['Fuck'], 'fr-BE')).toEqual([
      { target: 'step', stepId: 's1', code: 'blocked-term' },
    ]);
    // Language lists apply to their language only, and never inside a longer word.
    expect(check(['kut'], 'fr-BE')).toEqual([]);
    expect(check(['Kutje'])).toEqual([]);
    // A combining mark without a precomposed form stays inside its word.
    expect(check(['a̱kut'])).toEqual([]);
  });

  it('flags a diagnosis word, since cards and schemas never carry one (DM-04)', () => {
    expect(check(['Pilletje ADHD'])).toEqual([
      { target: 'step', stepId: 's1', code: 'diagnosis-term' },
    ]);
  });

  it('checks the title too, and reports each code once per label', () => {
    expect(check(['Opstaan'], 'nl-BE', 'kut kut https://x.be')).toEqual([
      { target: 'title', code: 'link-or-email' },
      { target: 'title', code: 'blocked-term' },
    ]);
  });

  it('never puts label text in a flag', () => {
    const flags = check(['SENTINEL kut'], 'nl-BE', 'SENTINEL\u200B');
    expect(flags.length).toBe(2);
    expect(JSON.stringify(flags)).not.toContain('SENTINEL');
  });

  it('ships a draft term list with blocked and diagnosis terms in lower case NFC', () => {
    for (const group of [LABEL_TERMS.blocked, LABEL_TERMS.clinical]) {
      for (const list of Object.values(group)) {
        for (const term of list) {
          expect(term).toBe(term.normalize('NFC').toLowerCase());
          expect(term).toMatch(/^[\p{L}\p{N}]+$/u);
        }
      }
    }
    expect(LABEL_TERMS.clinical['*']?.length).toBeGreaterThan(0);
  });
});
