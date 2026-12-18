import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * Floating menu anchored to a button. Handles outside clicks, Escape, arrow
 * keys, and positioning so it never leaves the viewport.
 */
export function openMenu(anchor, items, { align = 'start', width = null, label = 'Menu' } = {}) {
  closeMenu();
  const root = document.getElementById('overlay-root') || document.body;
  const menu = h('div', { class: 'menu', role: 'menu', 'aria-label': label });
  const buttons = [];

  for (const item of items) {
    if (!item) continue;
    if (item.separator) {
      menu.appendChild(h('div', { class: 'menu__sep', role: 'separator' }));
      continue;
    }
    if (item.label && item.heading) {
      menu.appendChild(h('p', { class: 'menu__label' }, item.label));
      continue;
    }
    const button = h(
      'button',
      {
        class: `menu__item ${item.danger ? 'menu__item--danger' : ''}`,
        type: 'button',
        role: 'menuitem',
        disabled: item.disabled || false,
        onclick: () => {
          close();
          if (item.onClick) item.onClick();
        },
      },
      item.icon ? icon(item.icon) : null,
      h('span', { class: 'truncate' }, item.label),
      item.hint ? h('span', { class: 'menu__hint' }, item.hint) : null,
      item.kbd ? h('kbd', null, item.kbd) : null
    );
    if (!item.disabled) buttons.push(button);
    menu.appendChild(button);
  }

  if (width) menu.style.width = `${width}px`;
  root.appendChild(menu);

  // Measure and place.
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  let left = align === 'end' ? rect.right - menuRect.width : rect.left;
  left = Math.min(Math.max(8, left), window.innerWidth - menuRect.width - 8);
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - 8) {
    top = Math.max(8, rect.top - menuRect.height - 6);
  }
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;

  let closed = false;
  const previouslyFocused = document.activeElement;
  const onDocPointer = (event) => {
    if (!menu.contains(event.target) && event.target !== anchor && !anchor.contains(event.target)) close();
  };
  const onKey = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      const next =
        event.key === 'ArrowDown'
          ? buttons[(index + 1) % buttons.length]
          : buttons[(index - 1 + buttons.length) % buttons.length];
      if (next) next.focus();
    }
    if (event.key === 'Tab') {
      // Keep focus cycling within the menu for a moment.
      const index = buttons.indexOf(document.activeElement);
      if (index === -1) return;
      const nextIndex = event.shiftKey ? index - 1 : index + 1;
      if (nextIndex < 0 || nextIndex >= buttons.length) {
        event.preventDefault();
        buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
      }
    }
  };
  const onReflow = () => close();

  document.addEventListener('pointerdown', onDocPointer, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onReflow);
  window.addEventListener('scroll', onReflow, true);

  setTimeout(() => {
    if (buttons[0]) buttons[0].focus({ preventScroll: true });
  }, 20);

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', onDocPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onReflow);
    window.removeEventListener('scroll', onReflow, true);
    menu.remove();
    active = null;
    if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
      try {
        previouslyFocused.focus({ preventScroll: true });
      } catch {
        /* gone */
      }
    }
  }

  const handle = { el: menu, close };
  active = handle;
  return handle;
}

let active = null;

export function closeMenu() {
  if (active) active.close();
}

export function isMenuOpen() {
  return Boolean(active);
}
