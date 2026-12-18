import { h, fill, focusLater } from './dom.js';
import { icon } from './icons.js';

/**
 * Accessible modal built on <dialog>. Returns the dialog plus a close()
 * function; the element is removed from the DOM after its close animation.
 */
export function openModal({
  title,
  subtitle,
  body,
  footer,
  size = '',
  label,
  className = '',
  flushBody = false,
  hideHead = false,
  onClose,
  initialFocus,
} = {}) {
  const root = document.getElementById('overlay-root') || document.body;
  const previousFocus = document.activeElement;
  let closed = false;
  let locked = false;

  const heading = h(
    'div',
    { class: 'modal__heading' },
    h('h2', { class: 'modal__title', id: `modal-title-${Date.now()}` }, title || ''),
    subtitle ? h('p', { class: 'modal__sub' }, subtitle) : null
  );

  const closeBtn = h(
    'button',
    {
      class: 'icon-btn icon-btn--ghost modal__close',
      type: 'button',
      'aria-label': 'Close',
      onclick: () => close(),
    },
    icon('x')
  );

  const bodyEl = h('div', { class: `modal__body ${flushBody ? 'modal__body--flush' : ''}`.trim() }, body || null);
  const footEl = footer ? h('div', { class: 'modal__foot' }, footer) : null;
  const dialog = h(
    'dialog',
    {
      class: `modal ${size ? `modal--${size}` : ''} ${className}`.trim(),
      'aria-labelledby': heading.querySelector('h2').id,
      'aria-label': label || title || 'Dialog',
    },
    hideHead ? null : h('header', { class: 'modal__head' }, heading, closeBtn),
    bodyEl,
    footEl
  );

  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!locked) close();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      focusLater(previousFocus, 20);
    }
    if (onClose) onClose();
  });
  dialog.addEventListener('mousedown', (event) => {
    if (event.target === dialog && !locked) close();
  });

  function close() {
    if (closed) return;
    closed = true;
    try {
      dialog.close();
    } catch {
      dialog.remove();
    }
  }

  root.appendChild(dialog);
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');

  // Focus the first useful control, preferring explicit targets.
  setTimeout(() => {
    const target =
      (initialFocus && (typeof initialFocus === 'string' ? dialog.querySelector(initialFocus) : initialFocus)) ||
      dialog.querySelector('input:not([type="hidden"]), textarea, select') ||
      dialog.querySelector('.modal__foot .btn--primary, button');
    if (target) {
      try {
        target.focus({ preventScroll: true });
        if (target.select && target.tagName === 'INPUT' && target.value) target.select();
      } catch {
        target.focus();
      }
    }
  }, 40);

  return {
    dialog,
    body: bodyEl,
    footer: footEl,
    heading,
    close,
    setTitle(next) {
      heading.querySelector('h2').textContent = next;
    },
    setSubtitle(next) {
      let sub = heading.querySelector('.modal__sub');
      if (!next) {
        if (sub) sub.remove();
        return;
      }
      if (!sub) {
        sub = h('p', { class: 'modal__sub' });
        heading.appendChild(sub);
      }
      sub.textContent = next;
    },
    setBody(...children) {
      fill(bodyEl, ...children);
    },
    setFooter(...children) {
      if (!footEl) return;
      fill(footEl, ...children);
    },
    setLocked(value) {
      locked = Boolean(value);
      closeBtn.disabled = locked;
    },
    setBusy(busy, labelText = 'Working…') {
      closeBtn.disabled = Boolean(busy);
      const buttons = dialog.querySelectorAll('.modal__foot .btn, .modal__body .btn');
      for (const btn of buttons) {
        if (btn.dataset.keepEnabled === 'true') continue;
        btn.disabled = Boolean(busy);
      }
      if (busy) dialog.setAttribute('data-busy', labelText);
      else dialog.removeAttribute('data-busy');
    },
  };
}

/** Promise-based confirmation dialog. Resolves true when confirmed. */
export function confirmDialog({
  title = 'Are you sure?',
  message = '',
  detail = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    let result = false;
    const modal = openModal({
      title,
      size: 'sm',
      body: h(
        'div',
        { class: 'stack', style: { gap: '8px' } },
        message ? h('p', { style: { color: 'var(--ink-2)', lineHeight: '1.6' } }, message) : null,
        detail ? h('p', { class: 'small muted' }, detail) : null
      ),
      footer: [
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            'data-keep-enabled': 'true',
            onclick: () => modal.close(),
          },
          cancelLabel
        ),
        h(
          'button',
          {
            class: `btn ${danger ? 'btn--danger' : 'btn--primary'}`,
            type: 'button',
            'data-action': 'confirm',
            onclick: () => {
              result = true;
              modal.close();
            },
          },
          confirmLabel
        ),
      ],
      onClose: () => resolve(result),
    });
    setTimeout(() => {
      const target = modal.dialog.querySelector('[data-action="confirm"]');
      if (target) target.focus({ preventScroll: true });
    }, 60);
  });
}

/** Promise-based single-field prompt. Resolves the trimmed string or null. */
export function promptDialog({
  title,
  message = '',
  label = 'Value',
  value = '',
  placeholder = '',
  confirmLabel = 'Save',
  type = 'text',
  multiline = false,
} = {}) {
  return new Promise((resolve) => {
    let result = null;
    const input = multiline
      ? h('textarea', { class: 'textarea', rows: 3, placeholder })
      : h('input', { class: 'input', type, value, placeholder });
    if (multiline) input.value = value;
    const form = h(
      'form',
      {
        class: 'stack',
        id: 'prompt-form',
        onsubmit: (event) => {
          event.preventDefault();
          result = input.value.trim();
          if (!result) {
            input.focus();
            return;
          }
          modal.close();
        },
      },
      message ? h('p', { class: 'small muted' }, message) : null,
      h('div', { class: 'field' }, h('label', { for: 'prompt-input' }, label), input)
    );
    input.id = 'prompt-input';
    const modal = openModal({
      title,
      size: 'sm',
      body: form,
      footer: [
        h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'),
        h('button', { class: 'btn btn--primary', type: 'submit', form: 'prompt-form' }, confirmLabel),
      ],
      onClose: () => resolve(result),
    });
  });
}
