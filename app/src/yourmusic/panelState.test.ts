import { describe, expect, it } from 'vitest';
import { LIMITS } from '../you/limits';
import type { ImportErrorCode, ImportProgress } from '../you/types';
import { DELETED, describeImportError, initialPanelState, progressAnnouncement, progressDetail, progressFraction, reducePanel, REMEMBER_FAILED, type PanelEvent, type PanelState } from './panelState';

const run = (events: PanelEvent[], from: PanelState = initialPanelState): PanelState => events.reduce(reducePanel, from);
const progress = (over: Partial<ImportProgress> = {}): ImportProgress => ({ bytes: 10 * 1024 * 1024, bytesTotal: 40 * 1024 * 1024, files: 2, filesTotal: 5, plays: 12345, ...over });
const loaded = (): PanelState => run([{ type: 'import-started' }, { type: 'import-finished' }]);

describe('panel state machine', () => {
  it('starts empty, with remembering off', () => {
    expect(initialPanelState).toMatchObject({ phase: 'import', hasData: false, remember: 'off', notice: null });
  });

  it('moves from the import form to importing to the summary', () => {
    const s1 = run([{ type: 'import-started' }]);
    expect(s1.phase).toBe('importing');
    const s2 = run([{ type: 'progress', progress: progress() }], s1);
    expect(s2.progress?.plays).toBe(12345);
    const s3 = run([{ type: 'import-finished' }], s2);
    expect(s3).toMatchObject({ phase: 'summary', hasData: true, origin: 'import', progress: null, notice: null });
  });

  it('ignores a second start and a progress report while not importing', () => {
    const importing = run([{ type: 'import-started' }, { type: 'progress', progress: progress() }]);
    expect(reducePanel(importing, { type: 'import-started' })).toBe(importing);
    expect(reducePanel(initialPanelState, { type: 'progress', progress: progress() })).toBe(initialPanelState);
  });

  it('returns to the form with a notice when the first import fails, and to the summary when data was already loaded', () => {
    const first = run([{ type: 'import-started' }, { type: 'import-failed', code: 'bad-archive', message: '' }]);
    expect(first.phase).toBe('import');
    expect(first.notice?.tone).toBe('problem');
    const again = run([{ type: 'import-form-opened' }, { type: 'import-started' }, { type: 'import-failed', code: 'cancelled', message: '' }], loaded());
    expect(again).toMatchObject({ phase: 'summary', hasData: true });
    expect(again.notice?.text).toMatch(/cancelled/i);
  });

  it('keeps the old data when a later import fails, and replaces it when one succeeds', () => {
    const s = run([{ type: 'import-form-opened' }, { type: 'import-started' }, { type: 'import-failed', code: 'failed', message: '' }], loaded());
    expect(s.hasData).toBe(true);
    expect(run([{ type: 'import-form-opened' }, { type: 'import-started' }, { type: 'import-finished' }], loaded()).origin).toBe('import');
  });

  it('goes back and forth between the form and the summary only when data exists', () => {
    expect(reducePanel(initialPanelState, { type: 'summary-opened' })).toBe(initialPanelState);
    expect(reducePanel(initialPanelState, { type: 'import-form-opened' })).toBe(initialPanelState);
    const s = run([{ type: 'import-form-opened' }], loaded());
    expect(s.phase).toBe('import');
    expect(run([{ type: 'summary-opened' }], s).phase).toBe('summary');
  });

  it('reports a names failure on the form without data, as a problem the visitor can retry', () => {
    const s = run([{ type: 'import-started' }, { type: 'names-failed' }]);
    expect(s.phase).toBe('import');
    expect(s.notice?.text).toMatch(/names/);
  });

  it('delete clears data and progress, keeps the storage verdict, and says so', () => {
    const s = run([{ type: 'remember-requested', on: true }, { type: 'remember-result', ok: true }, { type: 'deleted' }], loaded());
    expect(s).toEqual({ phase: 'import', hasData: false, origin: null, remember: 'off', progress: null, notice: DELETED });
    expect(run([{ type: 'storage-unavailable' }, { type: 'deleted' }]).remember).toBe('unavailable');
  });
});

describe('remember on this device', () => {
  it('ticking saves, a success turns it on, unticking turns it off', () => {
    let s = run([{ type: 'remember-requested', on: true }], loaded());
    expect(s.remember).toBe('saving');
    s = run([{ type: 'remember-result', ok: true }], s);
    expect(s.remember).toBe('on');
    s = run([{ type: 'remember-requested', on: false }], s);
    expect(s.remember).toBe('off');
  });

  it('a failed save shows a notice and leaves the box unticked, ready to try again', () => {
    const s = run([{ type: 'remember-requested', on: true }, { type: 'remember-result', ok: false }], loaded());
    expect(s).toMatchObject({ remember: 'failed', notice: REMEMBER_FAILED });
    expect(run([{ type: 'remember-requested', on: true }], s).remember).toBe('saving');
  });

  it('ignores a save result that arrives after the visitor unticked', () => {
    const s = run([{ type: 'remember-requested', on: true }, { type: 'remember-requested', on: false }, { type: 'remember-result', ok: true }], loaded());
    expect(s.remember).toBe('off');
  });

  it('cannot be turned on without data or where storage is unavailable', () => {
    expect(reducePanel(initialPanelState, { type: 'remember-requested', on: true })).toBe(initialPanelState);
    const s = run([{ type: 'storage-unavailable' }, { type: 'import-started' }, { type: 'import-finished' }, { type: 'remember-requested', on: true }]);
    expect(s.remember).toBe('unavailable');
  });

  it('keeps the choice across a new import, saving the new totals over the old ones', () => {
    const on = run([{ type: 'remember-requested', on: true }, { type: 'remember-result', ok: true }], loaded());
    const s = run([{ type: 'import-form-opened' }, { type: 'import-started' }, { type: 'import-finished' }], on);
    expect(s.remember).toBe('saving');
  });
});

describe('restoring stored totals', () => {
  it('shows them as loaded from this device, with remembering on', () => {
    expect(run([{ type: 'restored' }])).toMatchObject({ phase: 'summary', hasData: true, origin: 'device', remember: 'on' });
  });
  it('never replaces data the visitor has loaded or an import that is running', () => {
    const imported = loaded();
    expect(reducePanel(imported, { type: 'restored' })).toBe(imported);
    const importing = run([{ type: 'import-started' }]);
    expect(reducePanel(importing, { type: 'restored' })).toBe(importing);
  });
  it('does not turn remembering off when storage reports unavailable after a restore', () => {
    expect(run([{ type: 'restored' }, { type: 'storage-unavailable' }]).remember).toBe('on');
  });
});

describe('error messages', () => {
  const codes: ImportErrorCode[] = ['too-large', 'bad-archive', 'unsupported', 'no-data', 'cancelled', 'failed'];
  it('gives every code a plain sentence that never quotes the importer message or a file', () => {
    for (const code of codes) {
      const m = describeImportError(code, 'SECRET: Streaming_History_Audio_2019.json line 4');
      expect(m.text.length).toBeGreaterThan(20);
      expect(m.text).not.toContain('SECRET');
      expect(m.text).not.toMatch(/error|exception/i);
    }
  });
  it('treats no data as a normal outcome and says what was looked for', () => {
    const m = describeImportError('no-data');
    expect(m.tone).toBe('info');
    for (const looked of ['Spotify', 'Apple Music', 'artist column', 'text list']) expect(m.text).toContain(looked);
  });
  it('adds the unzip hint only for a nested archive', () => {
    expect(describeImportError('no-data', 'The archive contains another archive, which is not opened').text).toMatch(/unzip/);
    expect(describeImportError('no-data', 'No listening history was found in these files.').text).not.toMatch(/unzip/);
  });
  it('states the real limits for a too-large import', () => {
    const m = describeImportError('too-large').text;
    expect(m).toContain(String(LIMITS.maxFiles));
    expect(m).toContain('300 MB');
    expect(m).toContain('600 MB');
  });
  it('treats a cancel as information, not a problem', () => {
    expect(describeImportError('cancelled').tone).toBe('info');
  });
});

describe('progress text', () => {
  it('gives a share between 0 and 1, and nothing before the first report or with no bytes', () => {
    expect(progressFraction(progress())).toBe(0.25);
    expect(progressFraction(progress({ bytes: 99, bytesTotal: 50 }))).toBe(1);
    expect(progressFraction(null)).toBeNull();
    expect(progressFraction(progress({ bytesTotal: 0 }))).toBeNull();
  });
  it('shows bytes over bytes, the file being read and the plays counted', () => {
    expect(progressDetail(progress())).toBe('10 of 40 MB, file 3 of 5, 12,345 plays counted');
    expect(progressDetail(progress({ files: 5 }))).toBe('10 of 40 MB, file 5 of 5, 12,345 plays counted');
    expect(progressDetail(null)).toBe('Starting');
  });
  it('announces the file for assistive technology, not the byte count', () => {
    expect(progressAnnouncement(progress())).toBe('Reading file 3 of 5.');
    expect(progressAnnouncement(null)).toBe('Reading your files.');
  });
});
