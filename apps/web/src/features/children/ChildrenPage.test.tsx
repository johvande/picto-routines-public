import { CHILD_CONSENT_WORDING_VERSION, getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import { ChildrenPage, ChildrenView, type ChildrenState } from './ChildrenPage';
import type { Child } from './children-api';

const nl = getMessages('nl-BE');
const noop = () => {};
const handlers = { onAdd: noop, onAskDelete: noop, onCancelDelete: noop, onDelete: noop };

const lukas: Child = {
  id: '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d',
  nickname: 'Lukas',
  ageBand: '6-8',
  consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
};
const anna: Child = { ...lukas, id: 'b2', nickname: 'Anna', ageBand: null };

const render = (state: ChildrenState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ChildrenView state={state} {...handlers} />
    </I18nProvider>,
  );

const fill = (message: string | undefined, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (m, [k, v]) => m.replace(`{${k}}`, `<bdi>${v}</bdi>`),
    message ?? '',
  );

describe('ChildrenView', () => {
  it('lists each child with its age band and a link to start a routine', () => {
    const html = render({ status: 'loaded', children: [lukas, anna] });
    expect(html).toContain(`<h1>${nl['children.title']}</h1>`);
    expect(html).toContain('<h2><bdi>Lukas</bdi></h2>');
    expect(html).toContain(nl['children.ageBand.band6to8']);
    expect(html).toContain(`href="/children/${lukas.id}/start"`);
    expect(html).toContain(fill(nl['children.start'], { nickname: 'Anna' }));
  });

  it('shows the add form: nickname with hint, optional age band, no other fields (DM-04)', () => {
    const html = render({ status: 'loaded', children: [] });
    expect(html).toContain(nl['children.empty']);
    expect(html).toMatch(/<label for="child-nickname">/);
    // No maxLength: browsers count UTF-16 code units there, the API counts code points.
    expect(html).not.toMatch(/maxlength/i);
    expect(html).toContain('aria-describedby="child-nickname-hint"');
    expect(html).toContain(nl['children.add.nicknameHint']);
    expect(html).toMatch(/<label for="child-age-band">/);
    expect(html).toContain(nl['children.add.ageBandNone']);
    expect(html).toContain(nl['children.ageBand.band18plus']);
    // Exactly two fields: the nickname input and the age band select.
    expect(html.match(/<input /g)).toHaveLength(1);
    expect(html.match(/<select /g)).toHaveLength(1);
  });

  it.each([
    ['invalid', 'children.add.errorInvalid'],
    ['failed', 'children.add.errorFailed'],
  ] as const)('shows the %s add error as an alert', (error, id) => {
    const html = render({ status: 'loaded', children: [], addError: error });
    expect(html).toContain(nl[id]);
    expect(html).toContain('role="alert"');
  });

  it('disables the add button while a child is being added (no double add)', () => {
    const idle = render({ status: 'loaded', children: [] });
    expect(idle).not.toMatch(/<button type="submit" disabled/);
    const busy = render({ status: 'loaded', children: [], adding: true });
    expect(busy).toMatch(/<button type="submit" disabled="">/);
  });

  it('announces a added child in a status region', () => {
    const html = render({ status: 'loaded', children: [lukas], added: 'Lukas' });
    expect(html).toContain('role="status"');
    expect(html).toContain(fill(nl['children.add.done'], { nickname: 'Lukas' }));
  });

  it('asks for confirmation before deleting a child', () => {
    const before = render({ status: 'loaded', children: [lukas] });
    expect(before).toContain(fill(nl['children.delete'], { nickname: 'Lukas' }));
    expect(before).not.toContain(fill(nl['children.deleteConfirm'], { nickname: 'Lukas' }));
    const asking = render({ status: 'loaded', children: [lukas], confirmDelete: lukas.id });
    expect(asking).toContain(fill(nl['children.deleteConfirm'], { nickname: 'Lukas' }));
    expect(asking).toContain(nl['children.deleteCancel']);
  });

  it('shows every nickname only inside <bdi> (heading, links and delete buttons)', () => {
    for (const confirmDelete of [undefined, lukas.id]) {
      const html = render({ status: 'loaded', children: [lukas], confirmDelete, added: 'Lukas' });
      expect(html).toContain('<bdi>Lukas</bdi>');
      expect(html.replaceAll('<bdi>Lukas</bdi>', '')).not.toContain('Lukas');
    }
  });

  it('moves focus to the confirm button when the delete confirmation shows', () => {
    const asking = render({ status: 'loaded', children: [lukas, anna], confirmDelete: lukas.id });
    const buttons = asking.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    const focused = buttons.filter((b) => b.includes('autofocus'));
    expect(focused).toEqual([
      expect.stringContaining(fill(nl['children.deleteConfirm'], { nickname: 'Lukas' })),
    ]);
    expect(render({ status: 'loaded', children: [lukas] })).not.toContain('autofocus');
  });

  it.each<[ChildrenState]>([
    [{ status: 'loaded', children: [lukas] }],
    [{ status: 'loading' }],
    [{ status: 'error' }],
    [{ status: 'login-required' }],
  ])('%j has the children page title', (state) => {
    expect(render(state)).toContain(titleTag(nl, 'documentTitle.children'));
  });

  it('shows the loading, error and login-required states', () => {
    expect(render({ status: 'loading' })).toContain(nl['children.loading']);
    expect(render({ status: 'error' })).toContain(nl['children.error']);
    const login = render({ status: 'login-required' });
    expect(login).toContain(nl['children.loginRequired']);
    expect(login).toContain('href="/login"');
  });
});

describe('ChildrenPage', () => {
  it('starts in the loading state', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <ChildrenPage fetchImpl={() => new Promise(() => {})} />
      </I18nProvider>,
    );
    expect(html).toContain(nl['children.loading']);
  });
});
