'use strict';

const { parseJson, minorToNumber } = require('./util');

/** Shared row shapes so every endpoint returns tasks and transactions consistently. */

const TASK_SELECT = `
  SELECT t.*,
    (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id) AS subtask_total,
    (SELECT COUNT(*) FROM subtasks s WHERE s.task_id = t.id AND s.done = 1) AS subtask_done,
    n.title AS note_title
  FROM tasks t
  LEFT JOIN notes n ON n.id = t.note_id
`;

function mapTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    subject: row.subject || 'General',
    priority: row.priority,
    status: row.status || (row.done ? 'done' : 'todo'),
    due_date: row.due_date || null,
    reminder_at: row.reminder_at || null,
    repeat_rule: row.repeat_rule || 'none',
    tags: parseJson(row.tags, []),
    note_id: row.note_id ?? null,
    note_title: row.note_title || null,
    archived: Boolean(row.archived),
    done: Boolean(row.done),
    done_on: row.done_on || null,
    completed_at: row.completed_at || null,
    sort_order: Number(row.sort_order) || 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
    subtask_total: Number(row.subtask_total) || 0,
    subtask_done: Number(row.subtask_done) || 0,
    deleted_at: row.deleted_at || null,
  };
}

function mapSubtask(row) {
  return {
    id: row.id,
    task_id: row.task_id,
    title: row.title,
    done: Boolean(row.done),
    sort_order: Number(row.sort_order) || 0,
    created_at: row.created_at,
  };
}

const TX_SELECT = `
  SELECT t.*,
    c.name AS category_name, c.color AS category_color, c.parent_id AS category_parent_id,
    p.name AS payment_method_name, tk.title AS task_title
  FROM transactions t
  LEFT JOIN finance_categories c ON c.id = t.category_id
  LEFT JOIN payment_methods p ON p.id = t.payment_method_id
  LEFT JOIN tasks tk ON tk.id = t.task_id
`;

function mapTransaction(row) {
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    amount_minor: row.amount_minor,
    amount: minorToNumber(row.amount_minor),
    title: row.title,
    category_id: row.category_id ?? null,
    category_name: row.category_name || 'Uncategorised',
    category_color: row.category_color || '#7a8494',
    category_parent_id: row.category_parent_id ?? null,
    payment_method_id: row.payment_method_id ?? null,
    payment_method_name: row.payment_method_name || '',
    occurred_on: row.occurred_on,
    note: row.note || '',
    task_id: row.task_id ?? null,
    task_title: row.task_title || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

module.exports = {
  TASK_SELECT,
  TX_SELECT,
  mapTask,
  mapSubtask,
  mapTransaction,
};
