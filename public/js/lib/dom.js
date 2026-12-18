/**
 * Tiny DOM helpers. The app deliberately avoids a framework: these helpers
 * keep rendering code readable without adding a runtime dependency.
 */

const RESERVED = new Set([
  'value',
  'checked',
  'disabled',
  'selected',
  'hidden',
  'required',
  'readOnly',
  'multiple',
  'open',
  'html',
  'text',
  'class',
  'className',
  'dataset',
  'style',
  'ref',
  'on',
]);

function append(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) {
      append(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Create an element.
 * h('button', { class: 'btn', onclick: fn }, 'Save')
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'html') {
        el.innerHTML = String(value);
      } else if (key === 'text') {
        el.textContent = String(value);
      } else if (key === 'ref' && typeof value === 'function') {
        value(el);
      } else if (key === 'on' && typeof value === 'object') {
        for (const [event, handler] of Object.entries(value)) el.addEventListener(event, handler);
      } else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'dataset' && typeof value === 'object') {
        Object.assign(el.dataset, value);
      } else if (key === 'style' && typeof value === 'object') {
        Object.assign(el.style, value);
      } else if (key === 'class' || key === 'className') {
        el.className = String(value);
      } else if (key === 'value') {
        el.value = value;
      } else if (RESERVED.has(key)) {
        el[key] = value === '' ? true : value;
      } else {
        el.setAttribute(key, value === true ? '' : String(value));
      }
    }
  }
  append(el, children);
  return el;
}

/** Create a DocumentFragment from nodes/arrays/strings. */
export function frag(...children) {
  const f = document.createDocumentFragment();
  append(f, children);
  return f;
}

/** Replace all children of an element. */
export function fill(parent, ...children) {
  parent.replaceChildren(frag(...children));
  return parent;
}

export function clear(parent) {
  parent.replaceChildren();
  return parent;
}

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return [...root.querySelectorAll(selector)];
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Event delegation: on(root, 'click', '.item', handler) */
export function on(root, event, selector, handler) {
  const listener = (e) => {
    const target = e.target.closest(selector);
    if (target && root.contains(target)) handler(e, target);
  };
  root.addEventListener(event, listener);
  return () => root.removeEventListener(event, listener);
}

export function debounce(fn, wait = 250) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  wrapped.flush = (...args) => {
    clearTimeout(timer);
    fn(...args);
  };
  return wrapped;
}

export function throttle(fn, wait = 100) {
  let last = 0;
  let timer = null;
  return (...args) => {
    const now = Date.now();
    const remaining = wait - (now - last);
    if (remaining <= 0) {
      last = now;
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fn(...args);
      }, remaining);
    }
  };
}

export function uid(prefix = 'id') {
  const random =
    globalThis.crypto && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  return `${prefix}_${random}`.slice(0, 64);
}

/** Scroll a container so the element is visible without jumping the page. */
export function scrollIntoViewIfNeeded(el, container) {
  if (!el || !container) return;
  const elRect = el.getBoundingClientRect();
  const boxRect = container.getBoundingClientRect();
  if (elRect.top < boxRect.top) container.scrollTop -= boxRect.top - elRect.top + 8;
  else if (elRect.bottom > boxRect.bottom) container.scrollTop += elRect.bottom - boxRect.bottom + 8;
}

/** Move focus to a logical place after a dialog closes. */
export function focusLater(el, delay = 60) {
  if (!el) return;
  setTimeout(() => {
    try {
      el.focus({ preventScroll: true });
    } catch {
      /* element might be gone */
    }
  }, delay);
}

export function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    target.closest('[contenteditable="true"]') !== null
  );
}
