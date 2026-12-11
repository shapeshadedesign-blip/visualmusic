import { NameIndex, type LabelStore } from '../data/labels';
import { h } from './dom';

export interface SearchHandlers {
  /** Called with the chosen node index. `additive` is true for Shift+Enter or a shift-click on a result: add to the selection instead of replacing it. */
  onPick(i: number, additive: boolean): void;
  describe(i: number): string;
}

/** Search box: jumps to a genre or artist by name. Names are loaded on first use. */
export class Search {
  readonly el: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLUListElement;
  private readonly status: HTMLElement;
  private index: NameIndex | null = null;
  private results: number[] = [];
  private active = -1;

  constructor(private readonly names: LabelStore, private readonly handlers: SearchHandlers) {
    this.input = h('input', {
      type: 'search', class: 'search-input', placeholder: 'Search genres and artists', autocomplete: 'off', spellcheck: 'false',
      role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'search-results', 'aria-label': 'Search genres and artists',
    });
    this.list = h('ul', { class: 'results', id: 'search-results', role: 'listbox', hidden: true });
    this.status = h('p', { class: 'note', hidden: true });
    this.el = h('div', { class: 'search' }, this.input, this.status, this.list);

    this.input.addEventListener('focus', () => void names.load());
    this.input.addEventListener('input', () => this.refresh());
    this.input.addEventListener('keydown', (e) => this.key(e));
    names.onChange(() => this.refresh());
    document.addEventListener('pointerdown', (e) => {
      if (!this.el.contains(e.target as Node)) this.close();
    });
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  private refresh(): void {
    const s = this.names.state;
    const q = this.input.value.trim();
    this.status.hidden = true;
    if (q.length === 0) return this.close();
    if (s.status === 'loading' || s.status === 'idle') {
      this.say('Loading names');
      return this.close(false);
    }
    if (s.status === 'failed') {
      this.say('Names could not be loaded. Press Enter to try again.');
      return this.close(false);
    }
    this.index ??= new NameIndex(s.labels.labels);
    this.results = this.index.search(q, 8);
    this.active = this.results.length ? 0 : -1;
    if (!this.results.length) {
      this.say('No match');
      return this.close(false);
    }
    this.render();
  }

  private say(msg: string): void {
    this.status.textContent = msg;
    this.status.hidden = false;
  }

  private render(): void {
    this.list.replaceChildren(
      ...this.results.map((i, k) => {
        const li = h('li', { role: 'option', id: `sr-${k}`, 'aria-selected': String(k === this.active) }, h('span', { class: 'r-name', text: this.names.name(i) ?? '' }), h('span', { class: 'r-kind', text: this.handlers.describe(i) }));
        li.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          this.choose(i, e.shiftKey);
        });
        return li;
      }),
    );
    this.list.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');
    this.input.setAttribute('aria-activedescendant', `sr-${this.active}`);
  }

  private key(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!this.results.length) return;
      e.preventDefault();
      this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + this.results.length) % this.results.length;
      this.render();
    } else if (e.key === 'Enter') {
      if (this.names.state.status === 'failed') void this.names.load();
      else if (this.active >= 0) this.choose(this.results[this.active] as number, e.shiftKey);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      if (this.input.value) this.input.value = '';
      this.close();
      this.input.blur();
    }
  }

  private choose(i: number, additive = false): void {
    this.handlers.onPick(i, additive);
    this.input.value = this.names.name(i) ?? '';
    this.close();
    this.input.blur();
  }

  private close(clearStatus = true): void {
    this.list.hidden = true;
    this.results = [];
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
    if (clearStatus) this.status.hidden = true;
  }
}
