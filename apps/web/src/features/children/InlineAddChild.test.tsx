import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { AGE_BANDS, AGE_BAND_MESSAGES } from './children-api';
import { InlineAddChild } from './InlineAddChild';

const nl = getMessages('nl-BE');
const msg = (id: keyof typeof nl) => nl[id] ?? '';
/** A message as a literal in a regular expression. */
const re = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const render = (onCancel?: () => void) =>
  renderToStaticMarkup(
    <I18nProvider>
      <InlineAddChild onAdded={() => undefined} onCancel={onCancel} />
    </I18nProvider>,
  );

describe('InlineAddChild', () => {
  it('has the nickname field with its label and hint, without a native maxLength', () => {
    const out = render();
    expect(out).toMatch(
      new RegExp(
        `<label[^>]*for="add-child-nickname"[^>]*>${re(msg('children.add.nicknameLabel'))}<`,
      ),
    );
    expect(out).toMatch(/<input[^>]*id="add-child-nickname"[^>]*name="nickname"/);
    expect(out).toMatch(/<input[^>]*id="add-child-nickname"[^>]*required=""/);
    expect(out).toMatch(/<input[^>]*aria-describedby="add-child-nickname-hint"/);
    // The length is checked by the form (code points), so its own error can show.
    expect(out).not.toMatch(/<input[^>]*maxLength/i);
    expect(out).toContain(msg('children.add.nicknameHint'));
  });

  it('has a native age band select with "prefer not to say" and the 7 bands', () => {
    const out = render();
    expect(out).toMatch(
      new RegExp(
        `<label[^>]*for="add-child-age-band"[^>]*>${re(msg('children.add.ageBandLabel'))}<`,
      ),
    );
    const select = out.match(/<select[^>]*id="add-child-age-band"[\s\S]*?<\/select>/)?.[0] ?? '';
    expect(select).toMatch(/class="[^"]*border-line-strong/);
    const options = select.match(/<option[^>]*>[^<]*<\/option>/g) ?? [];
    expect(options).toHaveLength(8);
    expect(options[0]).toBe(
      `<option value="" selected="">${msg('children.add.ageBandNone')}</option>`,
    );
    AGE_BANDS.forEach((band, i) => {
      expect(options[i + 1]).toBe(
        `<option value="${band}">${msg(AGE_BAND_MESSAGES[band])}</option>`,
      );
    });
  });

  it('has the save button and no cancel without onCancel', () => {
    const out = render();
    expect(out).toMatch(new RegExp(`<button[^>]*type="submit"[^>]*>${msg('type.addChild.save')}<`));
    expect(out).not.toContain(msg('type.addChild.cancel'));
  });

  it('has a cancel button with onCancel', () => {
    const out = render(() => undefined);
    expect(out).toMatch(
      new RegExp(`<button[^>]*type="button"[^>]*>${msg('type.addChild.cancel')}<`),
    );
  });
});
