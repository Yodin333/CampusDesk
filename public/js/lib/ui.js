import { h } from './dom.js';
import { icon } from './icons.js';
import { money } from './format.js';

export function emptyState({ icon: iconName = 'inbox', title = 'Nothing here yet', text = '', actions = null } = {}) {
  return h(
    'div',
    { class: 'empty' },
    h('span', { class: 'empty__icon' }, icon(iconName, 'icon')),
    h('h3', { class: 'empty__title' }, title),
    text ? h('p', { class: 'empty__text' }, text) : null,
    actions ? h('div', { class: 'empty__actions' }, actions) : null
  );
}

export function errorState({ title = 'Could not load this page', text = '', onRetry = null } = {}) {
  return h(
    'div',
    { class: 'error-state' },
    h('span', { class: 'empty__icon' }, icon('alert-triangle', 'icon')),
    h('h3', { class: 'error-state__title' }, title),
    text ? h('p', { class: 'error-state__text' }, text) : null,
    onRetry ? h('button', { class: 'btn', type: 'button', onclick: onRetry }, icon('refresh'), 'Try again') : null
  );
}

export function loadingBlock({ rows = 3 } = {}) {
  return h(
    'div',
    { class: 'stack', 'aria-busy': 'true', 'aria-label': 'Loading' },
    h('div', { class: 'skeleton skeleton--title' }),
    ...Array.from({ length: rows }, () =>
      h('div', { class: 'skeleton skeleton--card', style: { height: '64px' } })
    )
  );
}

export function spinner(className = 'spinner') {
  return h('span', { class: className, role: 'status', 'aria-label': 'Loading' });
}

export function iconButton(name, { label, className = '', onClick, ...rest } = {}) {
  return h(
    'button',
    {
      class: `icon-btn ${className}`.trim(),
      type: 'button',
      'aria-label': label || name,
      title: rest.title || label || '',
      onclick: onClick,
      ...rest,
    },
    icon(name)
  );
}

export function card({ title, subtitle, actions = null, body = null, footer = null, flush = false, className = '', headClass = '' } = {}) {
  const el = h('section', { class: `card ${flush ? 'card--flush' : ''} ${className}`.trim() });
  if (title || actions) {
    el.appendChild(
      h(
        'header',
        { class: `card__head ${flush ? 'card__head--bordered' : ''} ${headClass}`.trim() },
        h(
          'div',
          { style: { minWidth: '0' } },
          title ? h('h2', { class: 'card__title' }, title) : null,
          subtitle ? h('p', { class: 'card__sub' }, subtitle) : null
        ),
        actions ? h('div', { class: 'row' }, actions) : null
      )
    );
  }
  if (body) el.appendChild(h('div', { class: 'card__body' }, body));
  if (footer) el.appendChild(h('footer', { class: 'card__foot' }, footer));
  return el;
}

export function statCard({ label, value, hint = null, iconName = null, tone = '', delta = null } = {}) {
  return h(
    'article',
    { class: `stat ${tone ? `stat--${tone}` : ''}`.trim() },
    h(
      'div',
      { class: 'stat__top' },
      h('span', { class: 'stat__label' }, label),
      iconName ? h('span', { class: 'stat__icon' }, icon(iconName, 'icon')) : null
    ),
    h('strong', { class: 'stat__value' }, value),
    hint || delta
      ? h(
          'span',
          { class: 'stat__hint' },
          delta !== null ? h('span', { class: `stat__delta ${delta >= 0 ? 'stat__delta--up' : 'stat__delta--down'}` }, `${delta >= 0 ? '+' : ''}${delta}%`) : null,
          hint ? h('span', null, hint) : null
        )
      : null
  );
}

export function priorityBadge(priority = 'medium') {
  const labels = { high: 'High', medium: 'Medium', low: 'Low' };
  return h(
    'span',
    { class: `priority priority--${priority}` },
    h('span', { class: 'dot' }),
    labels[priority] || 'Medium'
  );
}

export function tagList(tags = [], { max = 4 } = {}) {
  if (!tags || !tags.length) return null;
  const visible = tags.slice(0, max);
  return h(
    'span',
    { class: 'tag-list' },
    ...visible.map((tag) => h('span', { class: 'tag' }, tag)),
    tags.length > max ? h('span', { class: 'tag' }, `+${tags.length - max}`) : null
  );
}

export function moneyText(value, { kind = 'expense', showSign = true, className = '' } = {}) {
  const sign = showSign ? (kind === 'income' ? '+' : '−') : '';
  return h(
    'span',
    { class: `money ${kind === 'income' ? 'money--income' : 'money--expense'} ${className}`.trim() },
    `${sign}${money(Math.abs(value))}`
  );
}

export function progressBar(percent, { tone = '', large = false } = {}) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  return h(
    'div',
    { class: `progress ${large ? 'progress--lg' : ''}`, role: 'progressbar', 'aria-valuenow': Math.round(value), 'aria-valuemin': '0', 'aria-valuemax': '100' },
    h('span', { class: `progress__bar ${tone ? `progress__bar--${tone}` : ''}`, style: { width: `${value}%` } })
  );
}

/**
 * Segmented control. options: [{ value, label, icon }]
 * onChange receives the new value. The control updates itself for instant feel.
 */
export function segmented(options, value, onChange, { className = '', ariaLabel = 'View' } = {}) {
  const el = h('div', { class: `segmented ${className}`.trim(), role: 'tablist', 'aria-label': ariaLabel });
  const buttons = [];
  const setValue = (next) => {
    for (const button of buttons) {
      const active = button.dataset.value === next;
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
    }
  };
  for (const option of options) {
    const button = h(
      'button',
      {
        class: 'segmented__btn',
        type: 'button',
        role: 'tab',
        'data-value': option.value,
        'aria-selected': option.value === value ? 'true' : 'false',
        tabindex: option.value === value ? '0' : '-1',
        title: option.title || '',
        onclick: () => {
          setValue(option.value);
          onChange(option.value);
        },
      },
      option.icon ? icon(option.icon, 'icon') : null,
      option.label ? h('span', null, option.label) : null
    );
    buttons.push(button);
    el.appendChild(button);
  }
  el.setValue = setValue;
  return el;
}

export function switchControl(checked, onChange, { label = 'Toggle' } = {}) {
  const button = h('button', {
    class: 'switch',
    type: 'button',
    role: 'switch',
    'aria-checked': checked ? 'true' : 'false',
    'aria-label': label,
    onclick: () => {
      const next = button.getAttribute('aria-checked') !== 'true';
      button.setAttribute('aria-checked', next ? 'true' : 'false');
      onChange(next);
    },
  });
  return button;
}

export function field(label, control, { hint = null, error = null, id = null, className = '' } = {}) {
  return h(
    'div',
    { class: `field ${className}`.trim() },
    label
      ? h('label', { for: id || control.id || null }, label)
      : null,
    control,
    error ? h('p', { class: 'field__error' }, error) : hint ? h('p', { class: 'field__hint' }, hint) : null
  );
}

export function formRow(...fields) {
  return h('div', { class: 'field-row' }, ...fields);
}

export function sectionTitle(text, extra = null) {
  return h('div', { class: 'row' }, h('h2', { class: 'card__title' }, text), extra ? h('span', { class: 'spacer' }) : null, extra);
}

export function divider() {
  return h('hr');
}

/** Colour for a note swatch; keep in sync with NOTE_COLORS. */
export const NOTE_COLORS = {
  default: 'var(--line-strong)',
  amber: '#d9a03f',
  rose: '#cf6a8a',
  violet: '#8a76c9',
  blue: '#5d8ed6',
  green: '#4f9f76',
  slate: '#7b8794',
};

export function noteDot(color) {
  return h('span', {
    class: 'note-color-bar',
    style: { background: NOTE_COLORS[color] || NOTE_COLORS.default },
    title: color && color !== 'default' ? color : '',
  });
}

export function miniRow({ iconName, title, meta = null, amount = null, amountKind = '', onClick, titleAttr = '' }) {
  return h(
    'div',
    {
      class: 'mini-row',
      role: onClick ? 'button' : null,
      tabindex: onClick ? '0' : null,
      title: titleAttr || '',
      onclick: onClick,
      onkeydown: onClick
        ? (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onClick(e);
            }
          }
        : null,
    },
    iconName ? h('span', { class: 'mini-row__icon' }, icon(iconName, 'icon')) : null,
    h(
      'span',
      { class: 'mini-row__main' },
      h('span', { class: 'mini-row__title' }, title),
      meta ? h('span', { class: 'mini-row__meta' }, meta) : null
    ),
    amount ? h('span', { class: `mini-row__amount ${amountKind === 'income' ? 'mini-row__amount--income' : ''}` }, amount) : null
  );
}

export function keyHint(keys) {
  return h('span', { class: 'row', style: { gap: '4px' } }, ...keys.map((key) => h('kbd', null, key)));
}
