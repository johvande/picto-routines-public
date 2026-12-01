import { getMessages, messageFiles, type MessageId } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import { GUIDE_SECTIONS, GuidePage } from './GuidePage';

const nl = getMessages('nl-BE');
const html = renderToStaticMarkup(
  <I18nProvider>
    <MemoryRouter>
      <GuidePage />
    </MemoryRouter>
  </I18nProvider>,
);
const guideIds = (Object.keys(nl) as MessageId[]).filter((id) => id.startsWith('guide.'));
const itemIds: readonly MessageId[] = GUIDE_SECTIONS.flatMap((s) => s.items);

describe('GuidePage', () => {
  it('has the title, the intro and the tab title', () => {
    expect(html).toContain(`<h1>${nl['guide.title']}</h1>`);
    expect(html).toContain(nl['guide.intro']);
    expect(html).toContain(titleTag(nl, 'documentTitle.guide'));
  });

  it('lists every section at the top and links each entry to its heading', () => {
    for (const section of GUIDE_SECTIONS) {
      expect(html).toContain(`<a href="#${section.anchor}">${nl[section.title]}</a>`);
      expect(html).toContain(`<h2 id="${section.anchor}" tabindex="-1">${nl[section.title]}</h2>`);
    }
  });

  it('shows every tip of the message file, each starting with bold words', () => {
    expect([...itemIds].sort()).toEqual(guideIds.filter((id) => /\.item\d+$/.test(id)).sort());
    for (const id of itemIds) {
      expect(nl[id]).toMatch(/^<b>[^<]+<\/b> \S/);
      const text = nl[id].replace('<b>', '<strong>').replace('</b>', '</strong>');
      expect(html).toContain(`<li>${text}</li>`);
    }
    expect(html).not.toContain('<b>');
  });

  it('ends with the planning note and a way to the type screen', () => {
    expect(html).toContain(nl['guide.note']);
    expect(html).toContain(`<a href="/" data-discover="true">${nl['guide.start']}</a>`);
  });

  it('uses the wording of the tips page of the PDF', () => {
    expect(nl['guide.print.item3']).toContain('op ooghoogte van je kind, op een vaste plek');
    expect(nl['guide.use.item2']).toContain('Overloop de stappen samen voor jullie beginnen.');
    expect(nl['guide.use.item4']).toContain('naar de Klaar-plek brengen of het vakje afvinken');
    expect(nl['guide.print.item2']).toContain('Kleef het op elke kaart aan dezelfde kant.');
  });

  // PRV-07 and DM-04: planning help only. No diagnosis, therapy or treatment words.
  it.each(Object.entries(messageFiles))('makes no medical or therapy claims (%s)', (_l, file) => {
    const text = Object.entries(file.messages)
      .filter(([id]) => /^(guide|type\.tips|routines\.layout\.tip)\./.test(id))
      .map(([, value]) => value)
      .join(' ')
      .toLocaleLowerCase('nl');
    for (const word of [
      'autis',
      'adhd',
      'therap',
      'behandel',
      'diagnos',
      'stoornis',
      'treat',
      'disorder',
      'bewezen',
      'proven',
    ]) {
      expect(text).not.toContain(word);
    }
  });
});
