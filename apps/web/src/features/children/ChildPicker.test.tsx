import { CHILD_CONSENT_WORDING_VERSION } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import type { Child } from './children-api';
import { ChildPicker } from './ChildPicker';

const child = (id: string, nickname: string): Child => ({
  id,
  nickname,
  ageBand: null,
  consent: { given: true, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
});

const render = (disabled?: boolean) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ChildPicker
        children={[child('c-lukas', 'Lukas'), child('c-mila', 'Mila')]}
        childId="c-lukas"
        disabled={disabled}
        onChange={() => undefined}
        onAddChild={() => undefined}
      />
    </I18nProvider>,
  );

describe('ChildPicker', () => {
  it('is a pill button that names the selected child and opens a menu', () => {
    const out = render();
    expect(out).toMatch(/<button[^>]*aria-haspopup="menu"/);
    expect(out).toMatch(/<button[^>]*class="[^"]*rounded-full/);
    expect(out).toContain('Voor: <bdi>Lukas</bdi>');
    expect(out).not.toMatch(/<button[^>]*disabled=""/);
  });

  it('is disabled while the cards are made', () => {
    expect(render(true)).toMatch(/<button[^>]*disabled=""/);
  });
});
