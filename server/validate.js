'use strict';

const {
  HttpError,
  isDate,
  isMonth,
  isDateTimeLocal,
  amountToMinor,
  parseTags,
  parseId,
} = require('./util');

const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['todo', 'in_progress', 'done'];
const TASK_REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
const TRANSACTION_KINDS = ['expense', 'income'];
const NOTE_COLORS = ['default', 'amber', 'rose', 'violet', 'blue', 'green', 'slate'];
const NOTE_SORTS = ['updated', 'created', 'title'];
const THEMES = ['system', 'light', 'dark'];
const RECURRING_FREQUENCIES = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];

function text(value, field, { required = false, max = 200, fallback = '', trim = true } = {}) {
  if (value === null || value === undefined) {
    if (required) throw new HttpError(400, `${field} is required`);
    return fallback;
  }
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text`);
  const out = trim ? value.trim() : value;
  if (required && !out) throw new HttpError(400, `${field} is required`);
  if (out.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return out;
}

function optionalId(value, field) {
  if (value === null || value === undefined || value === '' || value === 0 || value === '0') return null;
  if (typeof value === 'object') throw new HttpError(400, `${field} is invalid`);
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, `${field} is invalid`);
  return id;
}

function bool(value, field, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  throw new HttpError(400, `${field} must be true or false`);
}

function oneOf(value, field, allowed, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}`);
  }
  if (!allowed.includes(value)) throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}`);
  return value;
}

function date(value, field, { required = false, fallback = null } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw new HttpError(400, `${field} is required`);
    return fallback;
  }
  if (!isDate(value)) throw new HttpError(400, `${field} must be a real date in YYYY-MM-DD format`);
  return value;
}

function month(value, field, { fallback = null } = {}) {
  if (value === null || value === undefined || value === '') {
    if (fallback) return fallback;
    throw new HttpError(400, `${field} must look like 2026-12`);
  }
  if (!isMonth(value)) throw new HttpError(400, `${field} must look like 2026-12`);
  return value;
}

function datetimeLocal(value, field) {
  if (value === null || value === undefined || value === '') return null;
  if (!isDateTimeLocal(value)) throw new HttpError(400, `${field} must be a valid date and time`);
  return value;
}

function color(value, field, fallback = '#7a8494') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new HttpError(400, `${field} must be a hex colour like #0f5c4e`);
  }
  return value.toLowerCase();
}

function clientId(value) {
  if (value === null || value === undefined || value === '') return null;
  const id = text(value, 'client_id', { max: 64 });
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new HttpError(400, 'client_id is invalid');
  return id;
}

function taskFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const current = existing || {};
  const status = has('status')
    ? oneOf(body.status, 'status', STATUSES)
    : current.status || (current.done ? 'done' : 'todo');

  return {
    title: has('title') ? text(body.title, 'title', { required: true, max: 200 }) : current.title,
    description: has('description')
      ? text(body.description, 'description', { max: 5000, trim: false })
      : current.description || '',
    subject: has('subject')
      ? text(body.subject, 'subject', { max: 60, fallback: 'General' }) || 'General'
      : current.subject || 'General',
    priority: has('priority')
      ? oneOf(body.priority, 'priority', PRIORITIES, 'medium')
      : current.priority || 'medium',
    status,
    due_date: has('due_date') ? date(body.due_date, 'due_date') : current.due_date ?? null,
    reminder_at: has('reminder_at')
      ? datetimeLocal(body.reminder_at, 'reminder_at')
      : current.reminder_at ?? null,
    repeat_rule: has('repeat_rule')
      ? oneOf(body.repeat_rule, 'repeat_rule', TASK_REPEATS, 'none')
      : current.repeat_rule || 'none',
    tags: has('tags') ? parseTags(body.tags) : parseTags(current.tags || '[]'),
    note_id: has('note_id') ? optionalId(body.note_id, 'note_id') : current.note_id ?? null,
    archived: has('archived') ? bool(body.archived, 'archived') : Boolean(current.archived),
    sort_order:
      body.sort_order === undefined || body.sort_order === null
        ? Number(current.sort_order) || 0
        : Number(body.sort_order),
  };
}

function subtaskFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  return {
    title: has('title') ? text(body.title, 'title', { required: true, max: 200 }) : existing.title,
    done: has('done') ? bool(body.done, 'done') : Boolean(existing.done),
    sort_order:
      body.sort_order === undefined || body.sort_order === null
        ? Number(existing.sort_order) || 0
        : Number(body.sort_order),
  };
}

function transactionFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const current = existing || {};
  const kind = has('kind') ? oneOf(body.kind, 'kind', TRANSACTION_KINDS) : current.kind || 'expense';
  let minor;
  if (has('amount')) {
    minor = amountToMinor(body.amount, { field: 'amount' });
  } else if (has('amount_minor')) {
    const n = Number(body.amount_minor);
    if (!Number.isSafeInteger(n) || n <= 0 || n > 10_000_000_000) {
      throw new HttpError(400, 'amount_minor is invalid');
    }
    minor = n;
  } else {
    minor = current.amount_minor;
  }
  return {
    kind,
    amount_minor: minor,
    title: has('title')
      ? text(body.title, 'title', { required: true, max: 200 })
      : current.title,
    category_id: has('category_id')
      ? optionalId(body.category_id, 'category_id')
      : current.category_id ?? null,
    payment_method_id: has('payment_method_id')
      ? optionalId(body.payment_method_id, 'payment_method_id')
      : current.payment_method_id ?? null,
    occurred_on: has('occurred_on')
      ? date(body.occurred_on, 'occurred_on', { required: true })
      : current.occurred_on,
    note: has('note') ? text(body.note, 'note', { max: 1000, trim: false }) : current.note || '',
    task_id: has('task_id') ? optionalId(body.task_id, 'task_id') : current.task_id ?? null,
    client_id: has('client_id') ? clientId(body.client_id) : current.client_id ?? null,
  };
}

function noteFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const current = existing || {};
  return {
    title: has('title') ? text(body.title, 'title', { max: 200, trim: false }) : current.title || '',
    content: has('content')
      ? text(body.content, 'content', { max: 200_000, trim: false })
      : current.content || '',
    folder: has('folder')
      ? text(body.folder, 'folder', { max: 60, fallback: 'General' }) || 'General'
      : current.folder || 'General',
    tags: has('tags') ? parseTags(body.tags) : parseTags(current.tags || '[]'),
    color: has('color') ? oneOf(body.color, 'color', NOTE_COLORS, 'default') : current.color || 'default',
    pinned: has('pinned') ? bool(body.pinned, 'pinned') : Boolean(current.pinned),
    favorite: has('favorite') ? bool(body.favorite, 'favorite') : Boolean(current.favorite),
    archived: has('archived') ? bool(body.archived, 'archived') : Boolean(current.archived),
    client_id: has('client_id') ? clientId(body.client_id) : current.client_id ?? null,
  };
}

function categoryFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  return {
    name: has('name')
      ? text(body.name, 'name', { required: true, max: 40 })
      : existing.name,
    kind: has('kind') ? oneOf(body.kind, 'kind', TRANSACTION_KINDS) : existing.kind || 'expense',
    parent_id: has('parent_id') ? optionalId(body.parent_id, 'parent_id') : existing.parent_id ?? null,
    color: has('color') ? color(body.color, 'color') : existing.color || '#7a8494',
    icon: has('icon') ? text(body.icon, 'icon', { max: 30, fallback: 'dots' }) : existing.icon || 'dots',
    archived: has('archived') ? bool(body.archived, 'archived') : Boolean(existing.archived),
  };
}

function budgetFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  let limit = existing.limit_minor;
  if (has('limit')) {
    limit = amountToMinor(body.limit, { field: 'limit' });
  } else if (has('limit_minor')) {
    const n = Number(body.limit_minor);
    if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, 'limit_minor is invalid');
    limit = n;
  }
  if (!limit) throw new HttpError(400, 'limit is required');
  return {
    month: has('month') ? month(body.month, 'month') : existing.month,
    category_id: has('category_id') ? optionalId(body.category_id, 'category_id') : existing.category_id ?? null,
    limit_minor: limit,
  };
}

function goalFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  let target = existing.target_minor;
  if (has('target')) target = amountToMinor(body.target, { field: 'target' });
  else if (has('target_minor')) target = Number(body.target_minor);
  if (!Number.isSafeInteger(target) || target <= 0) throw new HttpError(400, 'target must be a positive amount');

  let saved = existing.saved_minor ?? 0;
  if (has('saved')) saved = amountToMinor(body.saved, { field: 'saved', allowZero: true });
  else if (has('saved_minor')) saved = Number(body.saved_minor);
  if (!Number.isSafeInteger(saved) || saved < 0) throw new HttpError(400, 'saved amount is invalid');

  return {
    name: has('name') ? text(body.name, 'name', { required: true, max: 100 }) : existing.name,
    target_minor: target,
    saved_minor: saved,
    due_date: has('due_date') ? date(body.due_date, 'due_date') : existing.due_date ?? null,
    color: has('color') ? color(body.color, 'color', '#0f5c4e') : existing.color || '#0f5c4e',
    note: has('note') ? text(body.note, 'note', { max: 500 }) : existing.note || '',
    archived: has('archived') ? bool(body.archived, 'archived') : Boolean(existing.archived),
  };
}

function recurringFields(body, existing = {}) {
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  let minor = existing.amount_minor;
  if (has('amount')) minor = amountToMinor(body.amount, { field: 'amount' });
  else if (has('amount_minor')) minor = Number(body.amount_minor);
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new HttpError(400, 'amount is invalid');
  return {
    kind: has('kind') ? oneOf(body.kind, 'kind', TRANSACTION_KINDS) : existing.kind || 'expense',
    amount_minor: minor,
    title: has('title')
      ? text(body.title, 'title', { required: true, max: 200 })
      : existing.title,
    category_id: has('category_id') ? optionalId(body.category_id, 'category_id') : existing.category_id ?? null,
    payment_method_id: has('payment_method_id')
      ? optionalId(body.payment_method_id, 'payment_method_id')
      : existing.payment_method_id ?? null,
    note: has('note') ? text(body.note, 'note', { max: 1000 }) : existing.note || '',
    frequency: has('frequency')
      ? oneOf(body.frequency, 'frequency', RECURRING_FREQUENCIES)
      : existing.frequency || 'monthly',
    next_run: has('next_run')
      ? date(body.next_run, 'next_run', { required: true })
      : existing.next_run,
    active: has('active') ? bool(body.active, 'active') : existing.active === undefined ? true : Boolean(existing.active),
  };
}

const SETTING_VALIDATORS = {
  profile_name: (v) => text(v, 'profile_name', { max: 60 }),
  currency_code: (v) => {
    const code = text(v, 'currency_code', { max: 3 }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw new HttpError(400, 'currency_code must be a 3-letter code');
    return code;
  },
  currency_symbol: (v) => text(v, 'currency_symbol', { required: true, max: 6 }),
  currency_locale: (v) => {
    const locale = text(v, 'currency_locale', { max: 10 });
    if (!/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(locale)) throw new HttpError(400, 'currency_locale is invalid');
    return locale;
  },
  week_start: (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 6) throw new HttpError(400, 'week_start must be 0-6');
    return String(n);
  },
  theme: (v) => oneOf(v, 'theme', THEMES),
  notes_sort: (v) => oneOf(v, 'notes_sort', NOTE_SORTS),
  task_list: (v) => text(v, 'task_list', { max: 60, fallback: 'General' }) || 'General',
};

function settingsPatch(body) {
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    const validator = SETTING_VALIDATORS[key];
    if (!validator) continue; // ignore unknown keys instead of corrupting settings
    out[key] = validator(value);
  }
  if (!Object.keys(out).length) throw new HttpError(400, 'No valid settings were provided');
  return out;
}

module.exports = {
  PRIORITIES,
  STATUSES,
  TASK_REPEATS,
  TRANSACTION_KINDS,
  NOTE_COLORS,
  NOTE_SORTS,
  RECURRING_FREQUENCIES,
  text,
  bool,
  oneOf,
  date,
  month,
  datetimeLocal,
  color,
  optionalId,
  parseId,
  taskFields,
  subtaskFields,
  transactionFields,
  noteFields,
  categoryFields,
  budgetFields,
  goalFields,
  recurringFields,
  settingsPatch,
};
