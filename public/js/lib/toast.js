import { h } from './dom.js';
import { icon } from './icons.js';

const MAX_VISIBLE = 3;
const timers = new WeakMap();

function remove(el) {
  const timer = timers.get(el);
  if (timer) clearTimeout(timer);
  timers.delete(el);
  el.classList.add('toast--leaving');
  el.style.opacity = '0';
  el.style.transform = 'translateY(6px)';
  el.style.transition = 'opacity .16s ease, transform .16s ease';
  setTimeout(() => el.remove(), 180);
}

/**
 * Show a toast. Options: type ('info'|'success'|'error'), action {label, onClick},
 * duration in ms, dismissible.
 */
export function toast(message, options = {}) {
  const region = document.getElementById('toast-region');
  if (!region) return null;
  const { type = 'info', action = null, duration = type === 'error' ? 7000 : 4200, dismissible = true } = options;

  // Keep the stack calm: remove the oldest if we are at the limit.
  const existing = [...region.querySelectorAll('.toast')];
  while (existing.length >= MAX_VISIBLE) remove(existing.shift());

  const iconName = type === 'error' ? 'alert-circle' : type === 'success' ? 'check-circle' : 'info';
  const el = h(
    'div',
    { class: `toast toast--${type}`, role: type === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast__icon' }, icon(iconName, 'icon icon--sm')),
    h('span', { class: 'toast__text' }, message),
    action
      ? h(
          'button',
          {
            class: 'toast__action',
            type: 'button',
            onclick: () => {
              try {
                action.onClick();
              } finally {
                remove(el);
              }
            },
          },
          action.label
        )
      : null,
    dismissible
      ? h(
          'button',
          { class: 'toast__close', type: 'button', 'aria-label': 'Dismiss', onclick: () => remove(el) },
          icon('x', 'icon icon--xs')
        )
      : null
  );

  region.appendChild(el);
  if (duration > 0) timers.set(el, setTimeout(() => remove(el), duration));
  return el;
}

toast.success = (message, options = {}) => toast(message, { ...options, type: 'success' });
toast.error = (message, options = {}) => toast(message, { ...options, type: 'error' });
toast.info = (message, options = {}) => toast(message, { ...options, type: 'info' });
toast.undo = (message, onUndo) =>
  toast(message, { type: 'success', action: { label: 'Undo', onClick: onUndo }, duration: 6000 });

/** Show a caught error without leaking stack traces to the user. */
export function toastError(err, fallback = 'Something went wrong. Please try again.') {
  const message = err && err.message ? err.message : fallback;
  toast.error(message);
}
