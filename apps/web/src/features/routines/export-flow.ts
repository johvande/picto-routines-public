// The export button's flow (S-25, PDF-05, OFF-01): the API renders and stores the PDF of the
// version on screen in the private bucket and answers a signed URL; the page fetches the bytes,
// starts the download and keeps a copy on this device, so the parent can reprint without a
// network. A copy that cannot be kept (no Cache Storage, quota) does not stop the download.
import type { PreviewRefusal } from './routines-api';
import { downloadPdf, exportPdf, type ExportError } from './export-api';
import { pdfFileName, savePdf, type CacheStorageLike } from '../saved/saved-pdfs';

export type ExportState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'done'; savedOnDevice: boolean }
  | { status: 'error'; error: Exclude<ExportError, 'refused'> }
  | { status: 'error'; error: 'refused'; reason: PreviewRefusal };

export interface ExportInput {
  childId: string;
  routineId: string;
  version: number;
  /** The routine title: the file name and the label on the saved list of this device. */
  title: string;
  fetchImpl?: typeof fetch;
  storage: CacheStorageLike | undefined;
  /**
   * Hands the bytes to the browser as a file download. Answers false when the download was
   * dropped (a newer run, another version on screen): then no copy is kept on this device.
   */
  download: (bytes: Uint8Array, fileName: string) => boolean | void;
  now?: () => Date;
}

export async function runExport(
  input: ExportInput,
): Promise<Exclude<ExportState, { status: 'idle' | 'busy' }>> {
  const result = await exportPdf(input.childId, input.routineId, input.version, input.fetchImpl);
  if ('error' in result) {
    return result.error === 'refused'
      ? { status: 'error', error: 'refused', reason: result.reason }
      : { status: 'error', error: result.error };
  }
  let bytes: Uint8Array;
  try {
    bytes = await downloadPdf(result.pdf.url, input.fetchImpl);
  } catch {
    return { status: 'error', error: 'failed' };
  }
  const downloaded = input.download(bytes, pdfFileName(input.title)) !== false;
  let savedOnDevice = false;
  if (downloaded && input.storage) {
    try {
      await savePdf(
        input.storage,
        {
          id: result.pdf.id,
          title: input.title,
          version: result.pdf.version,
          pageCount: result.pdf.pageCount,
          savedAt: (input.now?.() ?? new Date()).toISOString(),
        },
        bytes,
      );
      savedOnDevice = true;
    } catch {
      savedOnDevice = false;
    }
  }
  return { status: 'done', savedOnDevice };
}

/**
 * Which export run is the latest: an older run that finishes later must not download a PDF of
 * a version no longer on screen, nor overwrite the newer run's status.
 */
export function latestRun(): { start(): number; isCurrent(run: number): boolean } {
  let latest = 0;
  return {
    start: () => (latest += 1),
    isCurrent: (run) => run === latest,
  };
}

/**
 * Runs an export as the latest run: it downloads only while it is still the latest run and
 * its version is still on screen (`stillShown`), and answers `onDone` only while both hold.
 */
export async function startLatestExport(
  runs: ReturnType<typeof latestRun>,
  input: ExportInput,
  stillShown: () => boolean,
  onDone: (state: Exclude<ExportState, { status: 'idle' | 'busy' }>) => void,
): Promise<void> {
  const run = runs.start();
  const done = await runExport({
    ...input,
    download: (bytes, name) => {
      if (!runs.isCurrent(run) || !stillShown()) return false;
      return input.download(bytes, name);
    },
  });
  if (runs.isCurrent(run) && stillShown()) onDone(done);
}

/** Starts a browser download of the bytes (a short-lived object URL on a hidden link). */
export function browserDownload(bytes: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Long enough for the browser to start the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
