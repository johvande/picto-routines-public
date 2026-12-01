import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { InstructionPanel } from './InstructionPanel';
import type { DiffEntry, PatchState } from './patch-flow';
import type { Draft, DraftStep } from './routines-api';

// Edit by instruction (S-30, criterion 2): the form, the change as a diff with apply and
// cancel, and what happened, in Dutch.

const nl = getMessages('nl') as Record<string, string>;
const render = (state: PatchState, disabled = false) =>
  renderToStaticMarkup(
    <I18nProvider>
      <InstructionPanel
        state={state}
        locale="nl-BE"
        disabled={disabled}
        onPropose={() => undefined}
        onApply={() => undefined}
        onCancel={() => undefined}
      />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
/** A message as a literal part of a regular expression. */
const re = (text: string | undefined) => (text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fill = (id: string, values: Record<string, string>) =>
  Object.entries(values).reduce((text, [k, v]) => text.replace(`{${k}}`, v), nl[id] ?? '');

const step = (id: string, label: string, extra: Partial<DraftStep> = {}): DraftStep => ({
  id,
  conceptId: `c.${id}`,
  label,
  time: null,
  symbol: { kind: 'unresolved' },
  method: 'hybrid-retrieval',
  candidates: [],
  flagged: false,
  doneBox: false,
  locationCopy: false,
  ...extra,
});
const after: Draft = {
  id: 'r1',
  version: 3,
  title: 'Na school',
  titleFlagged: false,
  locale: 'nl-BE',
  steps: [],
  symbols: {},
  photos: {},
  layout: null,
  routine: {},
};
const proposed = (diff: DiffEntry[], applying = false): PatchState => ({
  status: 'proposed',
  proposal: { baseVersion: 3, patch: {}, proposalId: 'p1', after },
  diff,
  applying,
});

describe('InstructionPanel', () => {
  it('is a named region with a labelled field described by the hint', () => {
    const html = render({ status: 'idle' });
    expect(html).toMatch(
      /^<section class="instruction-panel[^"]*" aria-labelledby="instruction-title">/,
    );
    expect(html).toMatch(
      new RegExp(`<h3 id="instruction-title"[^>]*>${re(nl['routines.instruction.title'])}</h3>`),
    );
    expect(html).toMatch(
      new RegExp(
        `<label[^>]*for="routine-instruction"[^>]*>${re(nl['routines.instruction.label'])}</label>`,
      ),
    );
    expect(html).toContain('aria-describedby="routine-instruction-hint"');
    expect(html).toContain('maxLength="1000"');
    expect(html).toContain(`>${nl['routines.instruction.submit']}</button>`);
    expect(html).toMatch(/<p role="status" aria-live="polite"[^>]*><\/p>/);
    expect(html).not.toContain(nl['routines.instruction.apply']);
  });

  it('says it is busy and marks the button, also while the routine saves', () => {
    expect(render({ status: 'busy' })).toContain(nl['routines.instruction.busy']);
    expect(render({ status: 'busy' })).toContain('aria-disabled="true"');
    expect(render({ status: 'idle' }, true)).toContain('aria-disabled="true"');
  });

  it('lists the change with apply and cancel', () => {
    const html = render(
      proposed([
        { kind: 'added', step: step('s4', 'Zwemles', { flagged: true }) },
        { kind: 'removed', step: step('s2', 'Bad') },
        { kind: 'renamed', before: step('s1', 'Fiets'), after: step('s1', 'Bus') },
        { kind: 'time', step: step('s1', 'Bus'), time: '07:30' },
        { kind: 'time', step: step('s3', 'Eten'), time: null },
        {
          kind: 'picture',
          step: step('s1', 'Bus', {
            symbol: { kind: 'set', setId: 't', setVersion: '1', symbolId: 'bus' },
          }),
        },
        { kind: 'moved', step: step('s3', 'Eten') },
      ]),
    );
    expect(html).toMatch(
      new RegExp(
        `<h4 id="instruction-diff-title"[^>]*>${re(nl['routines.instruction.diffTitle'])}</h4>`,
      ),
    );
    expect(html).toContain(fill('routines.instruction.added', { label: '<bdi>Zwemles</bdi>' }));
    expect(html).toContain(fill('routines.instruction.removed', { label: '<bdi>Bad</bdi>' }));
    expect(html).toContain(
      fill('routines.instruction.renamed', { before: '<bdi>Fiets</bdi>', after: '<bdi>Bus</bdi>' }),
    );
    expect(html).toContain(
      fill('routines.instruction.timeSet', { label: '<bdi>Bus</bdi>', time: '07:30' }),
    );
    expect(html).toContain(fill('routines.instruction.timeRemoved', { label: '<bdi>Eten</bdi>' }));
    expect(html).toContain(fill('routines.instruction.picture', { label: '<bdi>Bus</bdi>' }));
    expect(html).not.toContain(
      fill('routines.instruction.pictureUnresolved', { label: '<bdi>Bus</bdi>' }),
    );
    expect(html).toContain(fill('routines.instruction.moved', { label: '<bdi>Eten</bdi>' }));
    expect(html).toContain(escaped(nl['routines.instruction.flagged']!));
    expect(html).toContain(`>${re(nl['routines.instruction.apply'])}</button>`);
    expect(html).toContain(`>${nl['routines.instruction.cancel']}</button>`);
  });

  it('says when retrieval left the new picture unresolved', () => {
    const html = render(proposed([{ kind: 'picture', step: step('s1', 'Bus') }]));
    expect(html).toContain(
      fill('routines.instruction.pictureUnresolved', { label: '<bdi>Bus</bdi>' }),
    );
    expect(html).not.toContain(fill('routines.instruction.picture', { label: '<bdi>Bus</bdi>' }));
  });

  it('says when the sentence changes nothing, and does not offer to apply it', () => {
    const html = render(proposed([]));
    expect(html).toContain(escaped(nl['routines.instruction.noChange']!));
    expect(html).toMatch(
      new RegExp(
        `<button[^>]*aria-disabled="true"[^>]*>${re(nl['routines.instruction.apply'])}</button>`,
      ),
    );
    expect(html).not.toContain(nl['routines.instruction.flagged']);
  });

  it('says it is saving, then the stored version', () => {
    expect(render(proposed([{ kind: 'moved', step: step('s1', 'A') }], true))).toContain(
      nl['routines.instruction.applying'],
    );
    expect(render({ status: 'applied', version: 4 })).toContain(
      fill('routines.instruction.applied', { version: '4' }),
    );
  });

  it('names each error', () => {
    expect(render({ status: 'error', error: 'parse-failed' })).toMatch(
      new RegExp(
        `<p role="alert"[^>]*>${re(escaped(nl['routines.instruction.error.parseFailed']!))}</p>`,
      ),
    );
    expect(render({ status: 'error', error: 'conflict' })).toContain(
      escaped(nl['routines.instruction.error.conflict']!),
    );
    expect(render({ status: 'error', error: 'quota-exceeded' })).toContain(
      escaped(nl['routines.error.quotaExceeded']!),
    );
    expect(render({ status: 'error', error: 'consent-required' })).toContain(
      escaped(nl['routines.error.consentRequired']!),
    );
  });
});
