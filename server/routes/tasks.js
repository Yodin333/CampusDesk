'use strict';

const {
  HttpError,
  localDate,
  nowIso,
  nextOccurrence,
  addDays,
  likePattern,
  parseId,
  intParam,
  parseJson,
  clampText,
} = require('../util');
const { taskFields, subtaskFields, STATUSES } = require('../validate');
const { logActivity } = require('../db');
const { TASK_SELECT, mapTask, mapSubtask } = require('../models');

function getTaskRow(db, id) {
  return db.prepare(`${TASK_SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`).get(id) || null;
}

function getSubtasks(db, taskId) {
  return db
    .prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY sort_order, id')
    .all(taskId)
    .map(mapSubtask);
}

function assertNote(db, noteId) {
  if (!noteId) return;
  const note = db.prepare('SELECT id FROM notes WHERE id = ? AND deleted_at IS NULL').get(noteId);
  if (!note) throw new HttpError(400, 'The linked note no longer exists');
}

function shiftReminder(reminder, baseDue, nextDue) {
  if (!reminder || !baseDue || !nextDue) return reminder || null;
  const delta = Math.round(
    (Date.parse(`${nextDue}T00:00:00Z`) - Date.parse(`${baseDue}T00:00:00Z`)) / 86_400_000
  );
  if (!Number.isFinite(delta) || delta <= 0) return reminder;
  return `${addDays(reminder.slice(0, 10), delta)}${reminder.slice(10)}`;
}

/**
 * Completing a repeating task keeps the completed copy as history and creates a
 * fresh copy for the next occurrence. This is what makes a completed-tasks
 * history and "daily habit" tracking possible at the same time.
 */
function spawnNextOccurrence(db, task, nextSortOrder) {
  if (!task.repeat_rule || task.repeat_rule === 'none') return null;
  const base = task.due_date || localDate();
  let next = nextOccurrence(base, task.repeat_rule);
  const today = localDate();
  let guard = 0;
  while (next && next <= today && guard++ < 500) {
    next = nextOccurrence(next, task.repeat_rule);
  }
  if (!next) return null;

  const info = db
    .prepare(
      `INSERT INTO tasks
        (title, description, subject, priority, due_date, reminder_at, done, repeat, done_on,
         status, completed_at, updated_at, tags, sort_order, note_id, archived, repeat_rule, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, 'todo', NULL, ?, ?, ?, ?, 0, ?, ?)`
    )
    .run(
      task.title,
      task.description || '',
      task.subject || 'General',
      task.priority || 'medium',
      next,
      shiftReminder(task.reminder_at, base, next),
      task.repeat_rule === 'daily' ? 'daily' : 'none',
      nowIso(),
      task.tags || '[]',
      nextSortOrder,
      task.note_id ?? null,
      task.repeat_rule,
      nowIso()
    );

  const nextId = Number(info.lastInsertRowid);
  const subtasks = db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY sort_order, id').all(task.id);
  const insertSub = db.prepare(
    'INSERT INTO subtasks (task_id, title, done, sort_order, created_at) VALUES (?, ?, 0, ?, ?)'
  );
  for (const sub of subtasks) insertSub.run(nextId, sub.title, sub.sort_order, nowIso());
  logActivity(db, 'task', 'recurred', `Repeating task scheduled for ${next}: ${clampText(task.title, 120)}`, nextId);
  return nextId;
}

function nextSortOrderFor(db) {
  const row = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM tasks').get();
  return Number(row.n) + 1;
}

function readView(query) {
  const view = query.get('view') || 'all';
  const allowed = ['all', 'today', 'upcoming', 'overdue', 'completed', 'archived'];
  return allowed.includes(view) ? view : 'all';
}

function listTasks(db, query) {
  const where = ['t.deleted_at IS NULL'];
  const params = [];
  const view = readView(query);
  const status = query.get('status') || '';
  const today = localDate();

  if (view === 'archived') {
    where.push('t.archived = 1');
  } else {
    where.push('t.archived = 0');
  }

  if (view === 'completed' || status === 'done') {
    where.push("t.status = 'done'");
  } else if (status === 'open') {
    where.push("t.status IN ('todo', 'in_progress')");
  } else if (status && STATUSES.includes(status)) {
    where.push('t.status = ?');
    params.push(status);
  }

  if (view === 'today') {
    where.push('t.due_date = ?');
    params.push(today);
    where.push("t.status != 'done'");
  }
  if (view === 'upcoming') {
    where.push('t.due_date > ?');
    params.push(today);
    where.push("t.status != 'done'");
  }
  if (view === 'overdue') {
    where.push('t.due_date < ?');
    params.push(today);
    where.push("t.status != 'done'");
  }

  if (query.get('priority')) {
    const p = query.get('priority');
    if (!['low', 'medium', 'high'].includes(p)) throw new HttpError(400, 'priority filter is invalid');
    where.push('t.priority = ?');
    params.push(p);
  }
  if (query.get('list')) {
    where.push('t.subject = ?');
    params.push(query.get('list'));
  }
  if (query.get('tag')) {
    where.push("lower(t.tags) LIKE lower(?) ESCAPE '\\'");
    params.push(likePattern(`"${query.get('tag')}"`));
  }
  if (query.get('from')) {
    where.push('t.due_date >= ?');
    params.push(query.get('from'));
  }
  if (query.get('to')) {
    where.push('t.due_date <= ?');
    params.push(query.get('to'));
  }
  const q = (query.get('q') || '').trim();
  if (q) {
    where.push("(t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\' OR t.subject LIKE ? ESCAPE '\\')");
    const pattern = likePattern(q);
    params.push(pattern, pattern, pattern);
  }
  if (query.get('note_id')) {
    where.push('t.note_id = ?');
    params.push(parseId(query.get('note_id'), 'note_id'));
  }

  const sort = query.get('sort') || 'smart';
  const order = query.get('order') === 'desc' ? 'DESC' : 'ASC';
  const sorts = {
    smart: `t.done ASC, CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC, t.due_date ASC, t.sort_order ASC, t.id DESC`,
    due: `CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END ASC, t.due_date ${order}, t.sort_order ASC`,
    priority: `CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ${order}, t.due_date ASC`,
    created: `t.created_at ${order}`,
    updated: `t.updated_at ${order}`,
    title: `t.title COLLATE NOCASE ${order}`,
    manual: `t.sort_order ${order}, t.id ASC`,
  };
  const orderBy = sorts[sort] || sorts.smart;
  const limit = intParam(query.get('limit'), 500, { min: 1, max: 2000 });
  const offset = intParam(query.get('offset'), 0, { min: 0, max: 100000 });

  const rows = db
    .prepare(`${TASK_SELECT} WHERE ${where.join(' AND ')} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE ${where.join(' AND ')}`).get(...params).n;
  return { items: rows.map(mapTask), total: Number(total) };
}

function taskMeta(db) {
  const rows = db.prepare('SELECT subject, tags FROM tasks WHERE deleted_at IS NULL AND archived = 0').all();
  const lists = new Set();
  const tags = new Set();
  for (const row of rows) {
    if (row.subject) lists.add(row.subject);
    for (const tag of parseJson(row.tags, [])) tags.add(tag);
  }
  const counts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open,
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN status != 'done' AND due_date < ? THEN 1 ELSE 0 END) AS overdue
       FROM tasks WHERE deleted_at IS NULL AND archived = 0`
    )
    .get(localDate());
  return {
    lists: [...lists].sort((a, b) => a.localeCompare(b)),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
    counts: {
      open: Number(counts.open) || 0,
      done: Number(counts.done) || 0,
      overdue: Number(counts.overdue) || 0,
    },
  };
}

module.exports = function registerTaskRoutes(router, db) {
  router.get('/api/tasks/meta', () => taskMeta(db));

  router.get('/api/tasks', ({ query }) => listTasks(db, query));

  router.post('/api/tasks/reorder', ({ body }) => {
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) {
      throw new HttpError(400, 'items must be a non-empty list');
    }
    const update = db.prepare('UPDATE tasks SET sort_order = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const item of body.items) {
        const id = parseId(item.id);
        const order = Number(item.sort_order);
        if (!Number.isFinite(order)) throw new HttpError(400, 'sort_order is invalid');
        update.run(order, nowIso(), id);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return { ok: true };
  });

  router.get('/api/tasks/:id', ({ params }) => {
    const id = parseId(params.id);
    const row = getTaskRow(db, id);
    if (!row) throw new HttpError(404, 'Task not found');
    return { ...mapTask(row), subtasks: getSubtasks(db, id) };
  });

  router.post('/api/tasks', ({ body }) => {
    const input = taskFields(body);
    if (!input.title) throw new HttpError(400, 'title is required');
    if (input.note_id) assertNote(db, input.note_id);

    const clientId = body.client_id ? String(body.client_id) : null;
    if (clientId) {
      const existing = db.prepare('SELECT id FROM tasks WHERE client_id = ?').get(clientId);
      if (existing) {
        const row = getTaskRow(db, existing.id);
        return { status: 201, data: { ...mapTask(row), subtasks: getSubtasks(db, existing.id) } };
      }
    }

    const now = nowIso();
    const done = input.status === 'done' ? 1 : 0;
    const sortOrder = input.sort_order || nextSortOrderFor(db);
    const info = db
      .prepare(
        `INSERT INTO tasks
          (title, description, subject, priority, due_date, reminder_at, done, repeat, done_on,
           status, completed_at, updated_at, tags, sort_order, note_id, archived, repeat_rule, client_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.title,
        input.description,
        input.subject,
        input.priority,
        input.due_date,
        input.reminder_at,
        done,
        input.repeat_rule === 'daily' ? 'daily' : 'none',
        done ? localDate() : null,
        input.status,
        done ? now : null,
        now,
        JSON.stringify(input.tags),
        sortOrder,
        input.note_id,
        input.archived ? 1 : 0,
        input.repeat_rule,
        clientId,
        now
      );
    const id = Number(info.lastInsertRowid);
    logActivity(db, 'task', 'created', clampText(input.title, 120), id);
    const row = getTaskRow(db, id);
    return { status: 201, data: { ...mapTask(row), subtasks: [] } };
  });

  const updateTask = ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!existing) throw new HttpError(404, 'Task not found');
    const input = taskFields(body, existing);
    if (input.note_id) assertNote(db, input.note_id);

    const now = nowIso();
    const wasDone = existing.status === 'done' || Boolean(existing.done);
    const isDone = input.status === 'done';
    const completedAt = isDone ? (wasDone ? existing.completed_at || now : now) : null;
    const doneOn = isDone ? (wasDone ? existing.done_on || localDate() : localDate()) : null;

    db.prepare(
      `UPDATE tasks SET
        title = ?, description = ?, subject = ?, priority = ?, due_date = ?, reminder_at = ?,
        done = ?, repeat = ?, done_on = ?, status = ?, completed_at = ?, updated_at = ?,
        tags = ?, sort_order = ?, note_id = ?, archived = ?, repeat_rule = ?
       WHERE id = ?`
    ).run(
      input.title,
      input.description,
      input.subject,
      input.priority,
      input.due_date,
      input.reminder_at,
      isDone ? 1 : 0,
      input.repeat_rule === 'daily' ? 'daily' : 'none',
      doneOn,
      input.status,
      completedAt,
      now,
      JSON.stringify(input.tags),
      input.sort_order,
      input.note_id,
      input.archived ? 1 : 0,
      input.repeat_rule,
      id
    );

    logActivity(db, 'task', 'updated', clampText(input.title, 120), id);
    let nextTaskId = null;
    if (isDone && !wasDone) {
      const taskForSpawn = { ...existing, ...input, reminder_at: input.reminder_at, tags: JSON.stringify(input.tags) };
      nextTaskId = spawnNextOccurrence(db, taskForSpawn, nextSortOrderFor(db));
    }
    const row = getTaskRow(db, id);
    return { ...mapTask(row), subtasks: getSubtasks(db, id), next_task_id: nextTaskId };
  };

  router.put('/api/tasks/:id', updateTask);
  router.patch('/api/tasks/:id', updateTask);

  router.delete('/api/tasks/:id', ({ params }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT title FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!existing) throw new HttpError(404, 'Task not found');
    db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    logActivity(db, 'task', 'deleted', clampText(existing.title, 120), id);
    return { status: 204 };
  });

  router.post('/api/tasks/:taskId/subtasks', ({ params, body }) => {
    const taskId = parseId(params.taskId, 'taskId');
    const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL').get(taskId);
    if (!task) throw new HttpError(404, 'Task not found');
    const input = subtaskFields(body);
    if (!input.title) throw new HttpError(400, 'title is required');
    const max = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS n FROM subtasks WHERE task_id = ?').get(taskId);
    const info = db
      .prepare('INSERT INTO subtasks (task_id, title, done, sort_order, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(taskId, input.title, input.done ? 1 : 0, Number(max.n) + 1, nowIso());
    db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), taskId);
    const row = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(Number(info.lastInsertRowid));
    return { status: 201, data: mapSubtask(row) };
  });

  router.put('/api/subtasks/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Subtask not found');
    const input = subtaskFields(body, existing);
    db.prepare('UPDATE subtasks SET title = ?, done = ?, sort_order = ? WHERE id = ?').run(
      input.title,
      input.done ? 1 : 0,
      input.sort_order,
      id
    );
    db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), existing.task_id);
    return mapSubtask(db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id));
  });

  router.delete('/api/subtasks/:id', ({ params }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Subtask not found');
    db.prepare('DELETE FROM subtasks WHERE id = ?').run(id);
    db.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(nowIso(), existing.task_id);
    return { status: 204 };
  });

  return { mapTask, getTaskRow, getSubtasks };
};

module.exports.taskMeta = taskMeta;
