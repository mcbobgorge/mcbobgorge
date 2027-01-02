// Menus and hints of our own, in place of the ones that come with the browser. The menus work with a finger,
// a mouse, the keyboard and a screen reader.

import { el } from './panel.js';

let open = null; // the menu on screen, if there is one

function close(back = false) {
  if (!open) return;
  const { button, box, veil } = open;
  open = null;
  box.remove();
  veil.remove();
  button.setAttribute('aria-expanded', false);
  if (back) button.focus({ preventScroll: true });
}

addEventListener('resize', () => close());

/**
 * Let `button` open a menu. `items()` lists { value, name, note, art, on, off }: what it says, whether it is
 * the current choice, and whether it cannot be chosen. `ahead` runs as soon as someone reaches for the button.
 */
export function menu(button, { label, items, pick, ahead = () => {}, kind = '' }) {
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', false);
  button.addEventListener('pointerdown', ahead);
  button.addEventListener('focus', ahead);
  const show = () => {
    close();
    const choices = items().map(({ value, name, note, on, off }) => {
      const choice = el('button', { type: 'button', role: 'option', 'aria-selected': Boolean(on), disabled: Boolean(off), onclick: () => { close(true); if (!on) pick(value); } }, el('b', {}, name), note ? el('span', {}, note) : null);
      choice.dataset.value = value;
      return choice;
    });
    const box = el('div', { class: `menu ${kind}`, role: 'listbox', 'aria-label': label }, ...choices), at = button.getBoundingClientRect();
    const veil = el('div', { class: 'veil', onclick: () => close() }); // a tap beside the menu closes it and does nothing else
    document.body.append(veil, box);
    open = { button, box, veil };
    button.setAttribute('aria-expanded', true);
    const { offsetWidth: w, offsetHeight: h } = box, above = at.top > innerHeight - at.bottom;
    box.classList.toggle('above', above);
    box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, at.right - at.left > w || at.left + w < innerWidth - 8 ? at.left : at.right - w))}px`;
    box.style.top = `${above ? Math.max(8, at.top - h - 8) : Math.min(innerHeight - h - 8, at.bottom + 8)}px`;
    (choices.find((c) => c.getAttribute('aria-selected') === 'true') ?? choices.find((c) => !c.disabled))?.focus({ preventScroll: true });
    let typed = '', later;
    box.addEventListener('keydown', (e) => {
      const able = choices.filter((c) => !c.disabled), i = able.indexOf(document.activeElement);
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); return close(true); }
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: able.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); able[(to + able.length) % able.length].focus(); return; }
      if (e.key.length !== 1 || e.key === ' ') return;
      typed += e.key.toLowerCase(); // jump to what someone types
      clearTimeout(later); later = setTimeout(() => { typed = ''; }, 700);
      able.find((c) => c.textContent.toLowerCase().startsWith(typed))?.focus();
    });
  };
  button.addEventListener('click', show);
  button.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); } });
}

/** A few words about whatever the mouse rests on, if it has a `data-tip`. Fingers do without, and screen readers have labels. */
export function hints() {
  const box = el('div', { class: 'hint', 'aria-hidden': true });
  let over = null, wait;
  const hide = () => { clearTimeout(wait); box.remove(); over = null; };
  const show = () => {
    if (!over?.isConnected) return;
    box.textContent = over.dataset.tip;
    (over.closest('dialog') ?? document.body).append(box);
    const at = over.getBoundingClientRect(), { offsetWidth: w, offsetHeight: h } = box;
    box.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, at.left + at.width / 2 - w / 2))}px`;
    box.style.top = `${at.bottom + h + 14 < innerHeight ? at.bottom + 8 : at.top - h - 8}px`;
  };
  document.addEventListener('pointerover', (e) => {
    const on = e.pointerType === 'mouse' ? e.target.closest('[data-tip]') : null;
    if (on === over) return;
    hide();
    if (on) { over = on; wait = setTimeout(show, 500); }
  }, { passive: true });
  for (const type of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(type, hide, { capture: true, passive: true });
}
