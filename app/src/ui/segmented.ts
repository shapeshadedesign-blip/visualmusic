import { h } from './dom';

/** A segmented control: one choice from a short list, exposed as a radio group. */
export function segmented(label: string, options: { id: string; label: string }[], value: string, onChange: (id: string) => void): HTMLElement {
  return segmentedControl(label, options, value, onChange).el;
}

/** As `segmented`, plus a setter for when the value changes elsewhere. A value that matches no option leaves none selected but the group reachable by keyboard. */
export function segmentedControl(
  label: string,
  options: { id: string; label: string }[],
  value: string,
  onChange: (id: string) => void,
): { el: HTMLElement; set(id: string): void; setDisabled(id: string, disabled: boolean): void } {
  const root = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const buttons = options.map((o) => {
    const b = h('button', { type: 'button', role: 'radio', 'data-id': o.id, text: o.label });
    b.addEventListener('click', () => {
      set(o.id);
      onChange(o.id);
    });
    return b;
  });
  const set = (id: string): void => {
    const known = buttons.some((b) => b.dataset.id === id);
    buttons.forEach((b, k) => {
      const on = b.dataset.id === id;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on || (!known && k === 0) ? 0 : -1;
    });
  };
  root.addEventListener('keydown', (e) => {
    const i = buttons.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    // Disabled options are skipped.
    for (let step = 1; step <= buttons.length; step++) {
      const next = buttons[(i + d * step + buttons.length * step) % buttons.length] as HTMLButtonElement;
      if (next.disabled) continue;
      next.focus();
      next.click();
      return;
    }
  });
  const setDisabled = (id: string, disabled: boolean): void => {
    for (const b of buttons) if (b.dataset.id === id) b.disabled = disabled;
  };
  root.append(...buttons);
  set(value);
  return { el: root, set, setDisabled };
}
