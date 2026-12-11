import { h } from '../ui/dom';
import './panel.css';
import { COUNTING_HELP, EXPORT_HEADING, EXPORT_STEPS, EXPORT_WAIT, FILES_HINT, INTRO, PANEL_TITLE, PASTE_HINT, REMEMBER_HELP, REMEMBER_LABEL } from './copy';
import { progressAnnouncement, progressDetail, progressFraction, type PanelState, type Phase } from './panelState';
import type { SummaryView } from './summary';

export interface NamedWeight {
  node: number;
  name: string;
  /** Already formatted, for example "12,345 plays". */
  value: string;
}

/** Everything the done state shows. Built by the controller; the panel only draws it. */
export interface PanelData {
  summary: SummaryView;
  originNote: string;
  coverage: string;
  topGenres: NamedWeight[];
  topArtists: NamedWeight[];
  /** Memory only; empty for data loaded from this device. */
  unmatched: { name: string; plays: string }[];
}

export interface PanelActions {
  chooseFiles(files: File[]): void;
  folderDropped(): void;
  pasteList(text: string): void;
  cancel(): void;
  reopenImport(): void;
  backToSummary(): void;
  setLayer(on: boolean): void;
  setRemember(on: boolean): void;
  deleteData(): void;
  pick(node: number): void;
}

export interface PanelDeps {
  actions: PanelActions;
  /** The panel moved or changed size; labels on the map avoid it. */
  onLayout(): void;
  /** Where focus is now (injectable for tests). */
  activeElement?: () => Element | null;
}

const FILE_TYPES = '.json,.csv,.zip,.txt';

/**
 * The "Your music" dialog. It follows the About panel (an instrument-panel dialog with a Close button) but is non-modal,
 * so the map stays usable while a file is read. Escape closes it when focus is inside; focus goes into the panel on
 * open and back to the opener on close. The three phases (import form, importing, summary) are built once and shown or
 * hidden, so a focused control is never replaced under the visitor.
 */
export class YourMusicPanel {
  readonly el: HTMLDialogElement;
  private opener: HTMLElement | null = null;
  private shown: Phase | null = null;
  private shownData: PanelData | null = null;
  private announced = '';

  private readonly notice = h('p', { class: 'you-notice', role: 'status', hidden: true });
  private readonly importSec: HTMLElement;
  private readonly importingSec: HTMLElement;
  private readonly summarySec: HTMLElement;
  private readonly chooseButton = h('button', { type: 'button', class: 'link-button', text: 'Choose files' });
  private readonly pasteBox = h('textarea', { class: 'you-paste', rows: 4, id: 'you-paste', spellcheck: 'false', autocomplete: 'off' });
  private readonly replaceNote = h('p', { class: 'note', hidden: true, text: 'Importing again replaces the data now on the map.' });
  private readonly backButton = h('button', { type: 'button', class: 'link-button', hidden: true, text: 'Back to your summary' });
  private readonly bar = h('progress', { class: 'you-bar', max: 1, 'aria-label': 'Import progress' });
  private readonly detail = h('p', { class: 'you-detail' });
  private readonly status = h('p', { class: 'you-status', role: 'status', 'aria-live': 'polite' });
  private readonly cancelButton = h('button', { type: 'button', class: 'link-button', text: 'Cancel' });
  private readonly summaryBody = h('div', { class: 'you-summary-body' });
  private readonly layerInput = h('input', { type: 'checkbox', id: 'you-layer' });
  private readonly rememberRow: HTMLElement;
  private readonly rememberInput = h('input', { type: 'checkbox', id: 'you-remember' });
  private readonly rememberNote = h('p', { class: 'note' });

  constructor(private readonly deps: PanelDeps) {
    const a = deps.actions;
    const close = h('button', { type: 'button', class: 'icon-button', text: 'Close' });
    close.addEventListener('click', () => this.close());
    const title = h('h2', { id: 'you-title', text: PANEL_TITLE });
    this.el = h('dialog', { class: 'panel about you-panel', 'aria-labelledby': 'you-title' }, h('div', { class: 'panel-head' }, title, close));
    this.el.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key !== 'Escape') return;
      // Handled here, so the map's own Escape (clear the selection, close the dock) does not also act.
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });
    this.el.addEventListener('close', () => {
      deps.onLayout();
      const o = this.opener;
      this.opener = null;
      if (o?.isConnected) o.focus();
    });

    const fileInput = h('input', { type: 'file', class: 'you-file-input', multiple: true, accept: FILE_TYPES, hidden: true, 'aria-hidden': 'true', tabindex: -1 });
    fileInput.addEventListener('change', () => {
      const files = [...(fileInput.files ?? [])];
      fileInput.value = '';
      if (files.length) a.chooseFiles(files);
    });
    this.chooseButton.addEventListener('click', () => fileInput.click());
    const paste = h('button', { type: 'button', class: 'link-button', text: 'Read this list' });
    paste.addEventListener('click', () => a.pasteList(this.pasteBox.value));
    this.backButton.addEventListener('click', () => a.backToSummary());

    const drop = h('div', { class: 'you-drop' }, h('div', { class: 'you-drop-row' }, this.chooseButton, fileInput), h('p', { class: 'note', text: FILES_HINT }));
    this.wireDrop(drop);

    this.importSec = h(
      'section', { class: 'you-import' },
      this.backButton,
      h('p', { class: 'you-intro', text: INTRO }),
      this.replaceNote,
      h('h3', { text: 'Choose files' }),
      drop,
      h('h3', {}, h('label', { for: 'you-paste', text: 'Or paste a list' })),
      this.pasteBox,
      h('p', { class: 'note', text: PASTE_HINT }),
      paste,
      h('h3', { text: EXPORT_HEADING }),
      h('dl', { class: 'you-steps' }, ...EXPORT_STEPS.flatMap((s) => [h('dt', { text: s.service }), h('dd', { text: s.text })])),
      h('p', { class: 'note', text: EXPORT_WAIT }),
      this.countingHelp(),
    );

    this.cancelButton.addEventListener('click', () => a.cancel());
    this.importingSec = h('section', { class: 'you-importing', hidden: true }, h('h3', { text: 'Reading your files' }), this.bar, this.detail, this.status, h('p', { class: 'note', text: 'The map stays usable while this runs. Nothing leaves this browser.' }), this.cancelButton);

    this.layerInput.addEventListener('change', () => a.setLayer(this.layerInput.checked));
    this.rememberInput.addEventListener('change', () => a.setRemember(this.rememberInput.checked));
    const again = h('button', { type: 'button', class: 'link-button', text: 'Import different files' });
    again.addEventListener('click', () => a.reopenImport());
    const del = h('button', { type: 'button', class: 'link-button', text: 'Delete my data' });
    del.addEventListener('click', () => a.deleteData());
    this.rememberRow = h('div', { class: 'you-remember' }, row(this.rememberInput, REMEMBER_LABEL), h('p', { class: 'note', text: REMEMBER_HELP }), this.rememberNote);
    this.summarySec = h('section', { class: 'you-summary', hidden: true }, this.summaryBody, h('div', { class: 'you-controls' }, row(this.layerInput, 'Show on the map'), this.rememberRow), h('div', { class: 'you-actions' }, again, del));

    this.el.append(h('div', { class: 'you-body' }, this.notice, this.importSec, this.importingSec, this.summarySec));
  }

  get isOpen(): boolean {
    return this.el.hasAttribute('open');
  }

  /** Opens the panel (non-modal) and moves focus into it; `opener` gets focus back on close. */
  open(opener: HTMLElement | null): void {
    this.opener = opener;
    if (!this.isOpen) this.el.show();
    this.deps.onLayout();
    this.focusFor(this.shown ?? 'import');
  }

  close(): void {
    if (this.isOpen) this.el.close();
  }

  /** Draws the state. Rebuilds the summary only when the data object changed. */
  update(s: PanelState, data: PanelData | null, layerOn: boolean): void {
    const phaseChanged = this.shown !== s.phase;
    const hadFocus = this.hasFocus();
    this.shown = s.phase;

    this.notice.hidden = !s.notice;
    if (s.notice) {
      this.notice.textContent = s.notice.text;
      this.notice.className = `you-notice ${s.notice.tone}`;
    }
    this.importSec.hidden = s.phase !== 'import';
    this.importingSec.hidden = s.phase !== 'importing';
    this.summarySec.hidden = s.phase !== 'summary' || data === null;
    this.backButton.hidden = !s.hasData;
    this.replaceNote.hidden = !s.hasData;

    if (s.phase === 'importing') {
      const f = progressFraction(s.progress);
      if (f === null) this.bar.removeAttribute('value');
      else this.bar.setAttribute('value', f.toFixed(4));
      this.detail.textContent = progressDetail(s.progress);
      const say = progressAnnouncement(s.progress);
      if (say !== this.announced) {
        this.announced = say;
        this.status.textContent = say;
      }
    } else this.announced = '';

    if (data && data !== this.shownData) {
      this.shownData = data;
      this.buildSummary(data);
    } else if (!data) this.shownData = null;
    this.layerInput.checked = layerOn;
    this.rememberRow.hidden = s.remember === 'unavailable';
    this.rememberInput.checked = s.remember === 'on' || s.remember === 'saving';
    this.rememberInput.disabled = s.remember === 'saving';
    this.rememberNote.textContent = s.remember === 'on' ? 'Saved on this device.' : s.remember === 'saving' ? 'Saving' : '';

    if (phaseChanged && hadFocus && this.isOpen) this.focusFor(s.phase);
    this.deps.onLayout();
  }

  private hasFocus(): boolean {
    const active = this.deps.activeElement?.() ?? (typeof document === 'undefined' ? null : document.activeElement);
    return active !== null && this.el.contains(active);
  }

  private focusFor(phase: Phase): void {
    const target = phase === 'importing' ? this.cancelButton : phase === 'summary' ? this.summaryBody.querySelector<HTMLElement>('h3') : this.chooseButton;
    (target ?? this.chooseButton).focus();
  }

  private wireDrop(zone: HTMLElement): void {
    const over = (on: boolean): void => {
      zone.classList.toggle('is-over', on);
    };
    const target = this.el;
    target.addEventListener('dragover', (e) => {
      if (this.shown !== 'import') return;
      e.preventDefault();
      over(true);
    });
    target.addEventListener('dragleave', () => over(false));
    target.addEventListener('drop', (e) => {
      over(false);
      const ev = e as DragEvent;
      if (this.shown !== 'import') return;
      ev.preventDefault();
      const items = [...(ev.dataTransfer?.items ?? [])];
      if (items.some((i) => i.webkitGetAsEntry?.()?.isDirectory)) {
        this.deps.actions.folderDropped();
        return;
      }
      const files = [...(ev.dataTransfer?.files ?? [])];
      if (files.length) this.deps.actions.chooseFiles(files);
    });
  }

  private countingHelp(): HTMLElement {
    return h('details', { class: 'you-help' }, h('summary', { text: 'How the layer counts' }), ...COUNTING_HELP.map((t) => h('p', { class: 'note', text: t })));
  }

  private buildSummary(d: PanelData): void {
    const v = d.summary;
    const pick = this.deps.actions.pick;
    const list = (title: string, items: NamedWeight[], note?: string): HTMLElement =>
      h(
        'div', { class: 'you-list' },
        h('h4', { text: title }),
        h(
          'ol', { class: 'you-top' },
          ...items.map((it) => {
            const b = h('button', { type: 'button', class: 'album' }, h('span', { class: 'album-main' }, h('span', { class: 'album-title', text: it.name }), h('span', { class: 'album-year', text: it.value })));
            b.addEventListener('click', () => pick(it.node));
            return h('li', {}, b);
          }),
        ),
        note ? h('p', { class: 'note', text: note }) : null,
      );
    const unmatched = d.unmatched.length
      ? h(
          'details', { class: 'you-unmatched' },
          h('summary', { text: `Not on the map yet (${d.unmatched.length})` }),
          h('p', { class: 'note', text: 'The names with the most plays that did not match an artist on the map. This list is kept in memory only.' }),
          h('ol', { class: 'you-unmatched-list' }, ...d.unmatched.map((u) => h('li', {}, h('span', { text: u.name }), h('span', { class: 'album-year', text: u.plays })))),
        )
      : h('p', { class: 'note', text: 'The list of names that did not match is not saved. Import again to see it.' });
    this.summaryBody.replaceChildren(
      h('p', { class: 'note', text: d.originNote }),
      h('h3', { tabindex: -1, text: v.headline }),
      h('p', { class: 'you-matched', text: v.matched }),
      h('dl', { class: 'kv' }, ...v.rows.flatMap((r) => [h('dt', { text: r.label }), h('dd', { text: r.value })])),
      ...(v.warnings.length ? [h('ul', { class: 'you-warnings' }, ...v.warnings.map((w) => h('li', { text: w })))] : []),
      ...(v.skipped ? [h('p', { class: 'note', text: v.skipped })] : []),
      ...(v.viaAlias ? [h('p', { class: 'note', text: v.viaAlias })] : []),
      ...(v.ambiguous ? [h('p', { class: 'note', text: v.ambiguous })] : []),
      h('p', { class: 'note', text: d.coverage }),
      unmatched,
      list('Your top genres', d.topGenres, 'Each genre counts the plays of your artists linked to it in full, so genre totals add up to more than your plays. Nothing is passed up to parent genres.'),
      list('Your top artists', d.topArtists),
      this.countingHelp(),
    );
  }
}

function row(input: HTMLInputElement, label: string): HTMLElement {
  return h('label', { class: 'row', for: input.id }, input, h('span', { class: 'box' }), h('span', { class: 'row-label', text: label }));
}
