import { h } from './dom.js';
import { icon } from './icons.js';
import { dueHint, formatDate, formatReminder, relativeTime, money } from './format.js';
import { priorityBadge, tagList } from './ui.js';

/** Small row builders shared by the dashboard, list views and search. */

export function taskCheckbox(task, onToggle, { size = 23 } = {}) {
  const done = task.status === 'done';
  const button = h(
    'button',
    {
      class: 'check',
      type: 'button',
      'aria-pressed': done ? 'true' : 'false',
      'aria-label': done ? `Reopen ${task.title}` : `Complete ${task.title}`,
      style: size !== 23 ? { width: `${size}px`, height: `${size}px` } : null,
      onclick: (event) => {
        event.stopPropagation();
        onToggle(task);
      },
    },
    icon('check', 'icon')
  );
  return button;
}

export function taskMetaRow(task, { showList = true } = {}) {
  const bits = [];
  const hint = task.status === 'done' ? null : dueHint(task.due_date);
  if (task.due_date) {
    bits.push(
      h(
        'span',
        {
          class: `task-meta__item ${hint && hint.tone === 'danger' ? 'task-meta__item--danger' : ''} ${
            hint && hint.tone === 'warning' ? 'task-meta__item--warning' : ''
          }`,
          title: `Due ${formatDate(task.due_date)}`,
        },
        icon('calendar'),
        task.status === 'done' ? formatDate(task.due_date) : hint.text
      )
    );
  }
  if (task.reminder_at) {
    bits.push(
      h('span', { class: 'task-meta__item', title: 'Reminder' }, icon('clock'), formatReminder(task.reminder_at))
    );
  }
  if (showList && task.subject) {
    bits.push(h('span', { class: 'task-meta__item' }, icon('folder'), task.subject));
  }
  if (task.repeat_rule && task.repeat_rule !== 'none') {
    bits.push(h('span', { class: 'task-meta__item', title: `Repeats ${task.repeat_rule}` }, icon('repeat')));
  }
  if (task.subtask_total > 0) {
    bits.push(
      h(
        'span',
        { class: 'task-meta__item', title: `${task.subtask_done} of ${task.subtask_total} steps done` },
        icon('check-square'),
        `${task.subtask_done}/${task.subtask_total}`
      )
    );
  }
  if (task.note_title) {
    bits.push(h('span', { class: 'task-meta__item', title: `Linked note: ${task.note_title}` }, icon('file-text')));
  }
  if (!bits.length) return null;
  return h('div', { class: 'task-meta' }, ...bits);
}

/**
 * A single task row. The menu button is optional; callers that do not pass
 * `onMenu` get a clean row without a dead affordance.
 */
export function taskRow(task, { onOpen, onToggle, onMenu = null, showList = true, showPriority = true } = {}) {
  const done = task.status === 'done';
  return h(
    'div',
    {
      class: `task-row ${done ? 'is-done' : ''}`,
      role: 'button',
      tabindex: '0',
      'aria-label': `${task.title}. Open task details.`,
      onclick: (event) => {
        if (event.target.closest('button, a, input, select, textarea')) return;
        if (onOpen) onOpen(task);
      },
      onkeydown: (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (onOpen) onOpen(task);
        }
      },
    },
    onToggle ? taskCheckbox(task, onToggle) : h('span', { class: 'check', style: { borderStyle: 'dashed' } }),
    h(
      'div',
      { class: 'task-row__main' },
      h('span', { class: 'task-title' }, task.title),
      task.description ? h('span', { class: 'task-desc' }, task.description) : null,
      taskMetaRow(task, { showList }),
      task.tags && task.tags.length ? tagList(task.tags, { max: 3 }) : null
    ),
    h(
      'div',
      { class: 'task-row__side' },
      showPriority && task.status !== 'done' ? priorityBadge(task.priority) : null,
      onMenu
        ? h(
            'button',
            {
              class: 'icon-btn icon-btn--ghost task-row__menu',
              type: 'button',
              style: { width: '28px', height: '28px' },
              'aria-label': `Actions for ${task.title}`,
              onclick: (event) => {
                event.stopPropagation();
                onMenu(task, event.currentTarget);
              },
            },
            icon('more-horizontal', 'icon icon--sm')
          )
        : null
    )
  );
}

const CATEGORY_FALLBACK = {
  food: 'utensils',
  transport: 'bus',
  bills: 'receipt',
  books: 'book',
  education: 'graduation',
  fun: 'sparkles',
  health: 'heart',
  rent: 'home',
  shopping: 'bag',
  salary: 'wallet',
  allowance: 'gift',
  freelance: 'laptop',
  gift: 'gift',
};

export function categoryIconName(categoryName = '') {
  const key = String(categoryName).toLowerCase();
  for (const [needle, name] of Object.entries(CATEGORY_FALLBACK)) {
    if (key.includes(needle)) return name;
  }
  return 'receipt';
}

export function transactionRow(
  tx,
  { onOpen, onMenu = null, showDate = false, compact = false } = {}
) {
  const income = tx.kind === 'income';
  const color = tx.category_color || 'var(--line-strong)';
  return h(
    'div',
    {
      class: 'tx-row',
      role: 'button',
      tabindex: '0',
      'aria-label': `${tx.title}, ${income ? 'income' : 'expense'} ${money(tx.amount)}. Open transaction.`,
      onclick: (event) => {
        if (event.target.closest('button, a, input, select, textarea')) return;
        if (onOpen) onOpen(tx);
      },
      onkeydown: (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (onOpen) onOpen(tx);
        }
      },
    },
    h(
      'span',
      {
        class: 'tx-icon',
        style: { background: `${color}1f`, color },
        'aria-hidden': 'true',
      },
      icon(income ? 'trending-up' : categoryIconName(tx.category_name), 'icon')
    ),
    h(
      'span',
      { class: 'tx-main' },
      h('span', { class: 'tx-title' }, tx.title),
      h(
        'span',
        { class: 'tx-meta' },
        h('span', null, tx.category_name || 'Uncategorised'),
        tx.payment_method_name ? h('span', null, `· ${tx.payment_method_name}`) : null,
        showDate ? h('span', null, `· ${formatDate(tx.occurred_on, { withWeekday: false })}`) : null,
        !compact && tx.note ? h('span', { class: 'truncate', style: { maxWidth: '220px' } }, `· ${tx.note}`) : null
      )
    ),
    h(
      'span',
      { class: `tx-amount ${income ? 'tx-amount--income' : ''}` },
      `${income ? '+' : '−'}${money(Math.abs(tx.amount))}`
    ),
    onMenu
      ? h(
          'button',
          {
            class: 'icon-btn icon-btn--ghost tx-row__menu',
            type: 'button',
            style: { width: '28px', height: '28px' },
            'aria-label': `Actions for ${tx.title}`,
            onclick: (event) => {
              event.stopPropagation();
              onMenu(tx, event.currentTarget);
            },
          },
          icon('more-horizontal', 'icon icon--sm')
        )
      : null
  );
}

export function noteMiniRow(note, onOpen) {
  return h(
    'div',
    {
      class: 'mini-row',
      role: 'button',
      tabindex: '0',
      onclick: () => onOpen(note),
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(note);
        }
      },
    },
    h('span', { class: 'mini-row__icon' }, icon(note.pinned ? 'pin' : 'file-text', 'icon')),
    h(
      'span',
      { class: 'mini-row__main' },
      h('span', { class: 'mini-row__title' }, note.title || 'Untitled note'),
      h(
        'span',
        { class: 'mini-row__meta' },
        h('span', null, note.folder || 'General'),
        h('span', null, '·'),
        h('span', null, relativeTime(note.updated_at))
      )
    )
  );
}
