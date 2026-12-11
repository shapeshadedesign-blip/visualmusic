import { LIMITS } from '../you/limits';
import type { ImportErrorCode, ImportProgress } from '../you/types';

/** The state machine of the "Your music" panel. Pure: the DOM and the importer sit around it. */

export type Phase = 'import' | 'importing' | 'summary';
export type RememberState = 'unavailable' | 'off' | 'saving' | 'on' | 'failed';

export interface Notice {
  /** `problem` is for something the visitor may want to fix; `info` is for normal outcomes such as no data found or a cancel. */
  tone: 'info' | 'problem';
  text: string;
}

export interface PanelState {
  phase: Phase;
  hasData: boolean;
  origin: 'import' | 'device' | null;
  remember: RememberState;
  progress: ImportProgress | null;
  notice: Notice | null;
}

export type PanelEvent =
  | { type: 'import-started' }
  | { type: 'progress'; progress: ImportProgress }
  | { type: 'import-finished' }
  | { type: 'import-failed'; code: ImportErrorCode; message: string }
  | { type: 'names-failed' }
  | { type: 'notice'; notice: Notice }
  | { type: 'restored' }
  | { type: 'storage-unavailable' }
  | { type: 'remember-requested'; on: boolean }
  | { type: 'remember-result'; ok: boolean }
  | { type: 'import-form-opened' }
  | { type: 'summary-opened' }
  | { type: 'deleted' };

export const initialPanelState: PanelState = { phase: 'import', hasData: false, origin: null, remember: 'off', progress: null, notice: null };

const n = (v: number): string => v.toLocaleString('en-GB');

/**
 * A plain sentence for each failure. `no-data` is a normal outcome (the files were readable but held no history),
 * so it says what was looked for. `message` is the importer's own fixed text, used only to tell a nested zip apart.
 */
export function describeImportError(code: ImportErrorCode, message = ''): Notice {
  switch (code) {
    case 'no-data':
      return {
        tone: 'info',
        text:
          'No listening history was found in those files. Looked for: Spotify extended streaming history (Streaming_History_Audio_*.json or endsong_*.json), Spotify account data (StreamingHistory*.json), Apple Music play history CSVs, a CSV with an artist column, and a text list with one artist per line.' +
          (message.includes('another archive') ? ' The zip contains another zip, which is not opened: unzip it first and choose the files inside.' : ''),
      };
    case 'too-large':
      return {
        tone: 'problem',
        text: `That is more than can be read in one go: up to ${n(LIMITS.maxFiles)} files, ${LIMITS.maxFileBytes / 1024 / 1024} MB for one file and ${LIMITS.maxTotalBytes / 1024 / 1024} MB in all (a pasted list can be up to ${n(LIMITS.maxPasteChars)} characters). Try choosing only the streaming history files.`,
      };
    case 'bad-archive':
      return { tone: 'problem', text: 'That zip could not be read safely. It may be damaged, encrypted or built in a way that is not supported. Unzip it and choose the history files inside instead.' };
    case 'unsupported':
      return { tone: 'problem', text: 'This browser cannot run the importer, or a file type is not supported. Use .json, .csv, .zip or .txt files in a current version of Chrome, Edge, Firefox or Safari.' };
    case 'cancelled':
      return { tone: 'info', text: 'Import cancelled. Nothing was kept.' };
    case 'failed':
      return { tone: 'problem', text: 'Something went wrong while reading those files. Nothing was uploaded and nothing was kept. Try again, or try fewer files.' };
  }
}

export const NAMES_FAILED: Notice = {
  tone: 'problem',
  text: 'The artist names the map matches against could not be loaded, so nothing was read. Check your connection and try again.',
};

export const REMEMBER_FAILED: Notice = {
  tone: 'problem',
  text: 'This browser would not save your totals. Storage may be blocked or full. They stay loaded for this visit only.',
};

export const FOLDER_DROPPED: Notice = {
  tone: 'info',
  text: 'A folder cannot be dropped here. Open it and choose the files inside, or drop the .zip itself.',
};

export const DELETED: Notice = { tone: 'info', text: 'Your data was removed from memory and from this device.' };

export function reducePanel(s: PanelState, e: PanelEvent): PanelState {
  switch (e.type) {
    case 'import-started':
      return s.phase === 'importing' ? s : { ...s, phase: 'importing', progress: null, notice: null };
    case 'progress':
      return s.phase === 'importing' ? { ...s, progress: e.progress } : s;
    case 'import-finished':
      // Visitors who ticked "Remember" keep that choice: the new totals are saved over the old ones.
      return { ...s, phase: 'summary', hasData: true, origin: 'import', progress: null, notice: null, remember: s.remember === 'on' || s.remember === 'saving' ? 'saving' : s.remember };
    case 'import-failed':
      return { ...s, phase: s.hasData ? 'summary' : 'import', progress: null, notice: describeImportError(e.code, e.message) };
    case 'names-failed':
      return { ...s, phase: s.hasData ? 'summary' : 'import', progress: null, notice: NAMES_FAILED };
    case 'notice':
      return s.phase === 'importing' ? s : { ...s, notice: e.notice };
    case 'restored':
      // Never replaces what the visitor has loaded or is loading.
      return s.hasData || s.phase === 'importing' ? s : { ...s, phase: 'summary', hasData: true, origin: 'device', remember: 'on', notice: null };
    case 'storage-unavailable':
      return s.remember === 'on' ? s : { ...s, remember: 'unavailable' };
    case 'remember-requested':
      if (!s.hasData || s.remember === 'unavailable') return s;
      if (e.on) return s.remember === 'off' || s.remember === 'failed' ? { ...s, remember: 'saving', notice: null } : s;
      return { ...s, remember: 'off', notice: null };
    case 'remember-result':
      if (s.remember !== 'saving') return s;
      return e.ok ? { ...s, remember: 'on' } : { ...s, remember: 'failed', notice: REMEMBER_FAILED };
    case 'import-form-opened':
      return s.hasData && s.phase === 'summary' ? { ...s, phase: 'import', notice: null } : s;
    case 'summary-opened':
      return s.hasData && s.phase === 'import' ? { ...s, phase: 'summary', notice: null } : s;
    case 'deleted':
      return { phase: 'import', hasData: false, origin: null, remember: s.remember === 'unavailable' ? 'unavailable' : 'off', progress: null, notice: DELETED };
  }
}

/** Share of the import in 0..1 for the progress bar, or null before the first progress report. */
export function progressFraction(p: ImportProgress | null): number | null {
  if (!p || !(p.bytesTotal > 0)) return null;
  return Math.min(1, Math.max(0, p.bytes / p.bytesTotal));
}

const mb = (bytes: number): string => (bytes / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: 1, minimumFractionDigits: 0 });

/** Detail line under the bar: bytes over bytes, files and plays counted so far. */
export function progressDetail(p: ImportProgress | null): string {
  if (!p) return 'Starting';
  return `${mb(p.bytes)} of ${mb(p.bytesTotal)} MB, file ${n(Math.min(p.files + (p.files < p.filesTotal ? 1 : 0), p.filesTotal))} of ${n(p.filesTotal)}, ${n(p.plays)} plays counted`;
}

/** The short text for the screen-reader status line: changes only when the file changes, so it does not chatter. */
export function progressAnnouncement(p: ImportProgress | null): string {
  if (!p) return 'Reading your files.';
  return `Reading file ${n(Math.min(p.files + (p.files < p.filesTotal ? 1 : 0), p.filesTotal))} of ${n(p.filesTotal)}.`;
}
