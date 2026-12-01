// The photo picker (S-26, PIC-09): the parent's own photos to choose or delete, and a new photo
// to choose on the device, crop with sliders (no dragging needed) and save. The view is a plain
// function, so its element tree is read here; the canvas and upload run in the dialog.
import { getMessages } from '@picto/i18n';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormattedMessage } from 'react-intl';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { I18nProvider } from '../../I18nProvider';
import { PhotoPickerView, type PhotoPickerViewProps } from './PhotoPicker';

const nl = getMessages('nl-BE');
const A = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const B = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const props = (over: Partial<PhotoPickerViewProps> = {}): PhotoPickerViewProps => ({
  title: <FormattedMessage id="routines.photos.title" values={{ label: 'Fietsen' }} />,
  status: 'ready',
  photos: [
    { id: A, url: `/v1/photo-files/${A}?e=1&s=a` },
    { id: B, url: `/v1/photo-files/${B}?e=1&s=b` },
  ],
  controls: { zoom: 1, x: 0.5, y: 0.5 },
  hasImage: false,
  saving: false,
  onUse: () => {},
  onDelete: () => {},
  onFile: () => {},
  onControls: () => {},
  onSave: () => {},
  onClose: () => {},
  ...over,
});

const raw = (p: PhotoPickerViewProps) =>
  renderToStaticMarkup(<I18nProvider>{PhotoPickerView(p)}</I18nProvider>);
/** The markup without its look (class and kit attributes), so the tests read the structure. */
const html = (p: PhotoPickerViewProps) => raw(p).replace(/ (?:class|data-slot)="[^"]*"/g, '');

/** A message as React writes it into HTML ("foto's" has an apostrophe). */
const m = (id: keyof typeof nl) => (nl[id] ?? '').replaceAll("'", '&#x27;');

function findAll(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  // A kit Button renders a <button>, so it counts as one.
  const own = node.type === type || (type === 'button' && node.type === Button) ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

const call = (el: ReactElement<Record<string, unknown>> | undefined, prop: string, arg?: unknown) =>
  (el?.props[prop] as (a?: unknown) => void)(arg);

describe('PhotoPickerView (S-26)', () => {
  it('is a labelled modal dialog with a privacy hint', () => {
    const out = html(props());
    expect(raw(props())).toMatch(/<dialog[^>]*class="photo-picker[ "]/);
    expect(out).toMatch(/<dialog[^>]*aria-labelledby="photo-picker-title"/);
    expect(out).toContain(m('routines.photos.hint'));
  });

  it('lists the own photos as numbered buttons with their image, never a file name', () => {
    const onUse = vi.fn();
    const onDelete = vi.fn();
    const tree = PhotoPickerView(props({ onUse, onDelete }));
    const out = html(props());
    expect(out).toContain(
      `<img src="/v1/photo-files/${A}?e=1&amp;s=a" alt="" width="96" height="96"/>`,
    );
    expect(out).toContain(nl['routines.photos.use']?.replace('{number}', '2'));
    expect(out).toContain(nl['routines.photos.delete']?.replace('{number}', '1'));
    const buttons = findAll(tree, 'button');
    call(
      buttons.find((b) => b.props['data-photo'] === A && b.props['data-action'] === 'use'),
      'onClick',
    );
    call(
      buttons.find((b) => b.props['data-photo'] === B && b.props['data-action'] === 'delete'),
      'onClick',
    );
    expect(onUse).toHaveBeenCalledWith(A);
    expect(onDelete).toHaveBeenCalledWith(B);
  });

  it('says so when there are no photos yet, while loading and when loading failed', () => {
    expect(html(props({ photos: [] }))).toContain(m('routines.photos.none'));
    expect(html(props({ status: 'loading' }))).toContain(m('routines.photos.loading'));
    expect(html(props({ status: 'failed' }))).toContain(
      `role="alert">${m('routines.photos.loadFailed')}`,
    );
  });

  it('takes a JPEG or PNG from the device through a labelled file input', () => {
    const onFile = vi.fn();
    const out = html(props());
    expect(out).toMatch(/<label for="photo-picker-file">/);
    expect(out).toMatch(
      /<input type="file" id="photo-picker-file" accept="image\/jpeg,image\/png"/,
    );
    const input = findAll(PhotoPickerView(props({ onFile })), 'input').find(
      (i) => i.props['type'] === 'file',
    );
    const file = new Blob(['x'], { type: 'image/jpeg' });
    call(input, 'onChange', { currentTarget: { files: [file] } });
    expect(onFile).toHaveBeenCalledWith(file);
  });

  it('suggests photos of objects or places, linked to the file input (S26-7)', () => {
    const out = html(props());
    expect(m('routines.photos.fileHint')).not.toBe('');
    expect(out).toContain(`<p id="photo-picker-file-hint">${m('routines.photos.fileHint')}</p>`);
    expect(out).toMatch(
      /<input type="file" id="photo-picker-file"[^>]*aria-describedby="photo-picker-file-hint"/,
    );
  });

  it('crops with three labelled sliders once a photo is chosen', () => {
    expect(html(props())).not.toContain('photo-picker-zoom');
    const onControls = vi.fn();
    const tree = PhotoPickerView(props({ hasImage: true, onControls }));
    const out = html(props({ hasImage: true }));
    for (const id of ['zoom', 'x', 'y']) {
      expect(out).toMatch(new RegExp(`<label for="photo-picker-${id}">`));
      expect(out).toMatch(new RegExp(`<input type="range" id="photo-picker-${id}"`));
    }
    const zoom = findAll(tree, 'input').find((i) => i.props['id'] === 'photo-picker-zoom');
    call(zoom, 'onChange', { currentTarget: { value: '2.5' } });
    expect(onControls).toHaveBeenCalledWith({ zoom: 2.5, x: 0.5, y: 0.5 });
    const x = findAll(tree, 'input').find((i) => i.props['id'] === 'photo-picker-x');
    call(x, 'onChange', { currentTarget: { value: '25' } });
    expect(onControls).toHaveBeenCalledWith({ zoom: 1, x: 0.25, y: 0.5 });
    expect(raw(props({ hasImage: true }))).toContain(
      `<span id="photo-picker-preview-name" class="visually-hidden">${nl['routines.photos.preview']}</span>`,
    );
    expect(out).toMatch(/<canvas[^>]*role="img"[^>]*aria-labelledby="photo-picker-preview-name"/);
  });

  it('saves only with a photo and not twice at once', () => {
    const onSave = vi.fn();
    const save = (p: PhotoPickerViewProps) =>
      findAll(PhotoPickerView(p), 'button').find((b) => b.props['data-action'] === 'save');
    call(save(props({ hasImage: true, onSave })), 'onClick');
    expect(onSave).toHaveBeenCalledTimes(1);
    call(save(props({ hasImage: true, saving: true, onSave })), 'onClick');
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(html(props({ hasImage: true, saving: true }))).toContain(nl['routines.photos.saving']);
  });

  it('names what went wrong with the photo', () => {
    for (const [error, id] of [
      ['unreadable', 'routines.photos.error.unreadable'],
      ['too-small', 'routines.photos.error.tooSmall'],
      ['too-large', 'routines.photos.error.tooLarge'],
      ['unsupported', 'routines.photos.error.unsupported'],
      ['limit', 'routines.photos.error.limit'],
      ['failed', 'routines.photos.error.failed'],
      ['delete-failed', 'routines.photos.deleteFailed'],
    ] as const) {
      expect(html(props({ hasImage: true, error }))).toContain(`role="alert">${m(id)}`);
    }
  });
});
