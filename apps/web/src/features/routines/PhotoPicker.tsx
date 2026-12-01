import { useEffect, useRef, useState, type ChangeEvent, type ReactNode, type Ref } from 'react';
import { FormattedMessage } from 'react-intl';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { MAX_ZOOM, cropRect, type CropControls } from './crop';
import {
  deletePhoto,
  listPhotos,
  uploadPhoto,
  type OwnPhoto,
  type UploadError,
} from './photos-api';
import { DIALOG_PANEL, RESULT_BUTTON } from './SymbolPicker';

// The photo picker (S-26, PIC-09): a modal dialog where the parent uses one of their own photos
// for a step, or adds a new one: choose it on the device, crop a square with three sliders
// (keyboard and touch, no dragging needed, WCAG 2.5.7) and save. The crop runs on a canvas in
// the browser and is re-encoded as JPEG, so the camera's metadata (GPS position, time) never
// leaves the device; the file name is never sent. Photos stay private: they are shown through
// short-lived signed URLs only (BE-05). Native <dialog>, like the symbol picker.

export type PhotoPickerError = UploadError | 'unreadable' | 'too-small' | 'delete-failed';

export interface PhotoPickerViewProps {
  title: ReactNode;
  status: 'loading' | 'ready' | 'failed';
  photos: OwnPhoto[];
  controls: CropControls;
  /** A new photo was read and the crop preview shows it. */
  hasImage: boolean;
  saving: boolean;
  error?: PhotoPickerError;
  onUse: (photoId: string) => void;
  onDelete: (photoId: string) => void;
  onFile: (file: Blob) => void;
  onControls: (controls: CropControls) => void;
  onSave: () => void;
  onClose: () => void;
  onDialogClose?: () => void;
  dialogRef?: Ref<HTMLDialogElement>;
  previewRef?: Ref<HTMLCanvasElement>;
}

/** Side of the crop preview on screen, in CSS pixels. */
const PREVIEW_PX = 192;

const ERROR_MESSAGES = {
  unreadable: 'routines.photos.error.unreadable',
  'too-small': 'routines.photos.error.tooSmall',
  'too-large': 'routines.photos.error.tooLarge',
  unsupported: 'routines.photos.error.unsupported',
  limit: 'routines.photos.error.limit',
  failed: 'routines.photos.error.failed',
  'delete-failed': 'routines.photos.deleteFailed',
  // The editor shows the login state.
  'login-required': 'routines.editor.loginRequired',
} as const satisfies Record<PhotoPickerError, string>;

/** A slider's value, read without DOM types so tests need no DOM. */
const sliderValue = (event: ChangeEvent<HTMLInputElement>) => Number(event.currentTarget.value);

/** A plain function, not a component, so tests can read its element tree. */
export function PhotoPickerView({ dialogRef, previewRef, ...props }: PhotoPickerViewProps) {
  const { controls, saving } = props;
  let list: ReactNode;
  if (props.status === 'loading') {
    list = (
      <p role="status" className="m-0">
        <FormattedMessage id="routines.photos.loading" />
      </p>
    );
  } else if (props.status === 'failed') {
    list = (
      <p role="alert" className="m-0 text-danger">
        <FormattedMessage id="routines.photos.loadFailed" />
      </p>
    );
  } else if (props.photos.length === 0) {
    list = (
      <p className="m-0">
        <FormattedMessage id="routines.photos.none" />
      </p>
    );
  } else {
    list = (
      <ul className="photo-results m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2 p-0">
        {props.photos.map((photo, i) => (
          <li key={photo.id} className="grid gap-1">
            <button
              type="button"
              className={RESULT_BUTTON}
              data-photo={photo.id}
              data-action="use"
              onClick={() => props.onUse(photo.id)}
            >
              <img
                src={photo.url}
                alt=""
                width={96}
                height={96}
                className="size-24 rounded-md object-cover"
              />
              <span>
                <FormattedMessage id="routines.photos.use" values={{ number: i + 1 }} />
              </span>
            </button>
            <Button
              type="button"
              variant="ghost"
              className="text-danger"
              data-photo={photo.id}
              data-action="delete"
              onClick={() => props.onDelete(photo.id)}
            >
              <FormattedMessage id="routines.photos.delete" values={{ number: i + 1 }} />
            </Button>
          </li>
        ))}
      </ul>
    );
  }

  const file = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.currentTarget.files?.[0];
    if (chosen) props.onFile(chosen);
  };
  const slider = (id: 'zoom' | 'x' | 'y', message: string, value: number, max: number) => (
    <p className="photo-slider m-0 flex flex-wrap items-center gap-2">
      <Label className="flex-row" htmlFor={`photo-picker-${id}`}>
        <FormattedMessage id={message} />
      </Label>
      <input
        type="range"
        id={`photo-picker-${id}`}
        className="min-h-12 min-w-48 flex-1 accent-accent"
        min={id === 'zoom' ? 1 : 0}
        max={max}
        step={id === 'zoom' ? 0.1 : 1}
        value={value}
        onChange={(event) => {
          const n = sliderValue(event);
          props.onControls(
            id === 'zoom' ? { ...controls, zoom: n } : { ...controls, [id]: n / 100 },
          );
        }}
      />
    </p>
  );

  return (
    <dialog
      ref={dialogRef}
      className={`photo-picker w-[48rem] ${DIALOG_PANEL}`}
      aria-labelledby="photo-picker-title"
      onClose={props.onDialogClose}
    >
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="photo-picker-title" className="m-0 text-xl font-semibold">
            {props.title}
          </h2>
          <Button type="button" variant="secondary" onClick={props.onClose}>
            <FormattedMessage id="routines.photos.close" />
          </Button>
        </div>
        <p className="m-0">
          <FormattedMessage id="routines.photos.hint" />
        </p>
        <section aria-labelledby="photo-picker-yours" className="grid gap-2">
          <h3 id="photo-picker-yours" className="m-0 text-base font-semibold">
            <FormattedMessage id="routines.photos.yours" />
          </h3>
          {list}
        </section>
        <section aria-labelledby="photo-picker-new" className="grid gap-2">
          <h3 id="photo-picker-new" className="m-0 text-base font-semibold">
            <FormattedMessage id="routines.photos.new" />
          </h3>
          <p className="m-0 grid gap-2">
            <Label className="flex-row" htmlFor="photo-picker-file">
              <FormattedMessage id="routines.photos.file" />
            </Label>
            <input
              type="file"
              id="photo-picker-file"
              accept="image/jpeg,image/png"
              aria-describedby="photo-picker-file-hint"
              className="min-h-12 max-w-full font-sans text-ink file:me-3 file:min-h-12 file:cursor-pointer file:rounded-full file:border file:border-line file:bg-surface file:px-5 file:font-sans file:font-semibold file:text-ink"
              onChange={file}
            />
          </p>
          <p id="photo-picker-file-hint" className="m-0 text-sm text-muted">
            <FormattedMessage id="routines.photos.fileHint" />
          </p>
          {props.hasImage ? (
            <>
              <span id="photo-picker-preview-name" className="visually-hidden">
                <FormattedMessage id="routines.photos.preview" />
              </span>
              <canvas
                ref={previewRef}
                className="photo-crop-preview size-48 rounded-md border border-line-strong"
                width={PREVIEW_PX}
                height={PREVIEW_PX}
                role="img"
                aria-labelledby="photo-picker-preview-name"
              />
              {slider('zoom', 'routines.photos.zoom', controls.zoom, MAX_ZOOM)}
              {slider('x', 'routines.photos.moveX', Math.round(controls.x * 100), 100)}
              {slider('y', 'routines.photos.moveY', Math.round(controls.y * 100), 100)}
              <Button
                type="button"
                className="justify-self-start"
                data-action="save"
                aria-disabled={saving}
                onClick={() => {
                  if (!saving) props.onSave();
                }}
              >
                <FormattedMessage id="routines.photos.save" />
              </Button>
            </>
          ) : null}
          <p role="status" className="m-0">
            {saving ? <FormattedMessage id="routines.photos.saving" /> : null}
          </p>
        </section>
        {props.error ? (
          <p role="alert" className="m-0 text-danger">
            <FormattedMessage id={ERROR_MESSAGES[props.error]} />
          </p>
        ) : null}
      </div>
    </dialog>
  );
}

/** Photos larger than this are refused before decoding (a phone photo is a few MB). */
const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
/** JPEG quality of the uploaded crop. */
const JPEG_QUALITY = 0.9;

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));

/** The picker as a modal dialog: it lists the child's photos and crops and uploads a new one. */
export function PhotoPickerDialog({
  childId,
  title,
  onChoose,
  onClose,
  fetchImpl,
}: {
  childId: string;
  title: ReactNode;
  onChoose: (photoId: string) => void;
  onClose: () => void;
  fetchImpl?: typeof fetch;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const image = useRef<ImageBitmap | null>(null);
  const [status, setStatus] = useState<PhotoPickerViewProps['status']>('loading');
  const [photos, setPhotos] = useState<OwnPhoto[]>([]);
  const [controls, setControls] = useState<CropControls>({ zoom: 1, x: 0.5, y: 0.5 });
  const [hasImage, setHasImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<PhotoPickerError | undefined>();

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    // The decoded photo is let go when the dialog closes.
    return () => image.current?.close();
  }, []);

  useEffect(() => {
    let active = true;
    void listPhotos(childId, fetchImpl).then((result) => {
      if (!active) return;
      if (result === 'failed') setStatus('failed');
      else {
        setPhotos(result);
        setStatus('ready');
      }
    });
    return () => {
      active = false;
    };
  }, [childId, fetchImpl]);

  // Draw the crop preview whenever the photo or the sliders change.
  useEffect(() => {
    const bitmap = image.current;
    const canvas = preview.current;
    const rect = bitmap ? cropRect(bitmap, controls) : null;
    const context = canvas?.getContext('2d');
    if (!bitmap || !canvas || !context) return;
    // White under the photo, as in the uploaded JPEG (see save).
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (rect) {
      context.drawImage(
        bitmap,
        rect.sx,
        rect.sy,
        rect.side,
        rect.side,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    }
  }, [controls, hasImage]);

  const readFile = async (file: Blob) => {
    setError(undefined);
    if (file.size > MAX_SOURCE_BYTES) return setError('too-large');
    try {
      // The orientation the camera recorded is applied here, before its metadata is dropped.
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      // Closed while decoding: let the photo go.
      if (!dialog.current?.open) return bitmap.close();
      image.current?.close();
      image.current = bitmap;
      setControls({ zoom: 1, x: 0.5, y: 0.5 });
      setHasImage(true);
    } catch {
      setError('unreadable');
    }
  };

  const save = async () => {
    const bitmap = image.current;
    if (!bitmap) return;
    const rect = cropRect(bitmap, controls);
    if (!rect) return setError('too-small');
    setSaving(true);
    setError(undefined);
    const canvas = document.createElement('canvas');
    canvas.width = rect.out;
    canvas.height = rect.out;
    const context = canvas.getContext('2d');
    if (context) {
      // JPEG has no transparency: a transparent PNG gets a white card, not a black one.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, rect.out, rect.out);
      context.drawImage(bitmap, rect.sx, rect.sy, rect.side, rect.side, 0, 0, rect.out, rect.out);
    }
    const blob = await toBlob(canvas);
    const result = blob
      ? await uploadPhoto(childId, blob, fetchImpl)
      : { error: 'failed' as const };
    // Closed while uploading: the photo stays in the list, but the step is not changed.
    if (!dialog.current?.open) return;
    setSaving(false);
    if ('error' in result) return setError(result.error);
    choose(result.photo.id);
  };

  const choose = (photoId: string) => {
    // Closing first gives focus back to the button that opened the picker, inside the step.
    dialog.current?.close();
    onChoose(photoId);
  };

  const remove = async (photoId: string) => {
    setError(undefined);
    if ((await deletePhoto(childId, photoId, fetchImpl)) === 'failed')
      return setError('delete-failed');
    setPhotos((list) => list.filter((p) => p.id !== photoId));
  };

  return (
    <PhotoPickerViewComponent
      title={title}
      status={status}
      photos={photos}
      controls={controls}
      hasImage={hasImage}
      saving={saving}
      error={error}
      dialogRef={dialog}
      previewRef={preview}
      onUse={choose}
      onDelete={(id) => void remove(id)}
      onFile={(file) => void readFile(file)}
      onControls={setControls}
      onSave={() => void save()}
      onClose={() => dialog.current?.close()}
      onDialogClose={onClose}
    />
  );
}

/** The view as a component, so the refs are only passed on, never read in render. */
const PhotoPickerViewComponent = (props: PhotoPickerViewProps) => PhotoPickerView(props);
