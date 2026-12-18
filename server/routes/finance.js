'use strict';

const {
  HttpError,
  localDate,
  nowIso,
  isDate,
  currentMonth,
  monthBounds,
  shiftMonth,
  monthRange,
  nextOccurrence,
  likePattern,
  parseId,
  intParam,
  minorToNumber,
  amountToMinor,
  clampText,
} = require('../util');
const {
  transactionFields,
  categoryFields,
  budgetFields,
  goalFields,
  recurringFields,
  month: validateMonth,
  date: validateDate,
  text,
  oneOf,
} = require('../validate');
const { logActivity, getSettings } = require('../db');
const { TX_SELECT, mapTransaction } = require('../models');

function mapCategory(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    parent_id: row.parent_id ?? null,
    parent_name: row.parent_name || null,
    color: row.color,
    icon: row.icon,
    archived: Boolean(row.archived),
    usage: Number(row.usage) || 0,
    children: Number(row.children) || 0,
  };
}

function mapMethod(row) {
  return {
    id: row.id,
    name: row.name,
    archived: Boolean(row.archived),
    usage: Number(row.usage) || 0,
  };
}

function mapBudget(row) {
  const spent = Number(row.spent) || 0;
  return {
    id: row.id,
    month: row.month,
    category_id: row.category_id ?? null,
    category_name: row.category_name || 'All expenses',
    category_color: row.category_color || '#0f5c4e',
    limit_minor: row.limit_minor,
    limit: minorToNumber(row.limit_minor),
    spent_minor: spent,
    spent: minorToNumber(spent),
    percent: row.limit_minor > 0 ? Math.round((spent / row.limit_minor) * 100) : 0,
    remaining_minor: row.limit_minor - spent,
    remaining: minorToNumber(row.limit_minor - spent),
  };
}

function mapGoal(row) {
  return {
    id: row.id,
    name: row.name,
    target_minor: row.target_minor,
    target: minorToNumber(row.target_minor),
    saved_minor: row.saved_minor,
    saved: minorToNumber(row.saved_minor),
    due_date: row.due_date || null,
    color: row.color,
    note: row.note || '',
    archived: Boolean(row.archived),
    percent: row.target_minor > 0 ? Math.min(100, Math.round((row.saved_minor / row.target_minor) * 100)) : 0,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function mapRecurring(row) {
  return {
    id: row.id,
    kind: row.kind,
    amount_minor: row.amount_minor,
    amount: minorToNumber(row.amount_minor),
    title: row.title,
    category_id: row.category_id ?? null,
    category_name: row.category_name || 'Uncategorised',
    category_color: row.category_color || '#7a8494',
    payment_method_id: row.payment_method_id ?? null,
    payment_method_name: row.payment_method_name || '',
    note: row.note || '',
    frequency: row.frequency,
    next_run: row.next_run,
    last_run: row.last_run || null,
    active: Boolean(row.active),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function defaultCategoryId(db, kind) {
  const preferred = kind === 'income' ? 'Other income' : 'Other';
  const row =
    db
      .prepare(
        'SELECT id FROM finance_categories WHERE kind = ? AND lower(name) = lower(?) AND archived = 0 LIMIT 1'
      )
      .get(kind, preferred) ||
    db.prepare('SELECT id FROM finance_categories WHERE kind = ? AND archived = 0 ORDER BY id LIMIT 1').get(kind);
  return row ? row.id : null;
}

function resolveCategory(db, id, kind) {
  if (!id) return defaultCategoryId(db, kind);
  const row = db.prepare('SELECT id, kind FROM finance_categories WHERE id = ?').get(id);
  if (!row) throw new HttpError(400, 'Category not found');
  if (row.kind !== kind) throw new HttpError(400, `That category is for ${row.kind}s, not ${kind}s`);
  return row.id;
}

function resolveMethod(db, id) {
  if (!id) return null;
  const row = db.prepare('SELECT id FROM payment_methods WHERE id = ?').get(id);
  if (!row) throw new HttpError(400, 'Payment method not found');
  return row.id;
}

function resolveTask(db, id) {
  if (!id) return null;
  const row = db.prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!row) throw new HttpError(400, 'The linked task no longer exists');
  return row.id;
}

function recurringSelect() {
  return `
    SELECT r.*, c.name AS category_name, c.color AS category_color, p.name AS payment_method_name
    FROM recurring_rules r
    LEFT JOIN finance_categories c ON c.id = r.category_id
    LEFT JOIN payment_methods p ON p.id = r.payment_method_id
  `;
}

/**
 * Post any recurring transactions that have come due. This runs lazily when
 * finance data is read, so no background worker or cron is required.
 */
function processRecurring(db) {
  const today = localDate();
  const due = db.prepare('SELECT * FROM recurring_rules WHERE active = 1 AND next_run <= ?').all(today);
  if (!due.length) return 0;
  const insert = db.prepare(
    `INSERT INTO transactions (kind, amount_minor, title, category_id, payment_method_id, occurred_on, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const update = db.prepare('UPDATE recurring_rules SET next_run = ?, last_run = ?, updated_at = ? WHERE id = ?');
  let posted = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const rule of due) {
      let next = rule.next_run;
      let guard = 0;
      let last = rule.last_run;
      while (next && next <= today && guard++ < 120) {
        insert.run(
          rule.kind,
          rule.amount_minor,
          rule.title,
          rule.category_id,
          rule.payment_method_id,
          next,
          rule.note || '',
          nowIso(),
          nowIso()
        );
        posted++;
        last = next;
        next = nextOccurrence(next, rule.frequency);
      }
      update.run(next || rule.next_run, last, nowIso(), rule.id);
      logActivity(db, 'finance', 'recurring', `Posted ${clampText(rule.title, 100)} automatically`, rule.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return posted;
}

function rangeFromQuery(query) {
  const month = query.get('month');
  let from = query.get('from');
  let to = query.get('to');
  if (month) {
    validateMonth(month, 'month');
    const bounds = monthBounds(month);
    from = bounds.from;
    to = bounds.to;
  }
  if (!from && !to) {
    const bounds = monthBounds(currentMonth());
    from = bounds.from;
    to = bounds.to;
  }
  if (!from) from = `${String(to).slice(0, 7)}-01`;
  if (!to) to = monthBounds(String(from).slice(0, 7)).to;
  validateDate(from, 'from', { required: true });
  validateDate(to, 'to', { required: true });
  if (from > to) throw new HttpError(400, 'The start date must be before the end date');
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
  if (span > 1095) throw new HttpError(400, 'Choose a range of three years or less');
  return { from, to };
}

function buildTxFilter(db, query) {
  const { from, to } = rangeFromQuery(query);
  const where = ['t.occurred_on >= ?', 't.occurred_on <= ?'];
  const params = [from, to];

  const kind = query.get('kind');
  if (kind) {
    if (!['expense', 'income'].includes(kind)) throw new HttpError(400, 'kind must be expense or income');
    where.push('t.kind = ?');
    params.push(kind);
  }
  if (query.get('category')) {
    const categoryId = parseId(query.get('category'), 'category');
    where.push('(t.category_id = ? OR t.category_id IN (SELECT id FROM finance_categories WHERE parent_id = ?))');
    params.push(categoryId, categoryId);
  }
  if (query.get('method')) {
    where.push('t.payment_method_id = ?');
    params.push(parseId(query.get('method'), 'method'));
  }
  const q = (query.get('q') || '').trim();
  if (q) {
    const pattern = likePattern(q);
    where.push("(t.title LIKE ? ESCAPE '\\' OR t.note LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')");
    params.push(pattern, pattern, pattern);
  }
  if (query.get('task_id')) {
    where.push('t.task_id = ?');
    params.push(parseId(query.get('task_id')));
  }
  return { where, params, from, to };
}

function totalsFor(db, where, params) {
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN t.kind = 'income' THEN t.amount_minor ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN t.kind = 'expense' THEN t.amount_minor ELSE 0 END), 0) AS expense,
        COUNT(*) AS count
      FROM transactions t
      LEFT JOIN finance_categories c ON c.id = t.category_id
      WHERE ${where.join(' AND ')}`
    )
    .get(...params);
  return {
    income: Number(row.income) || 0,
    expense: Number(row.expense) || 0,
    net: (Number(row.income) || 0) - (Number(row.expense) || 0),
    count: Number(row.count) || 0,
  };
}

function budgetStatus(db, month) {
  const bounds = monthBounds(month);
  const rows = db
    .prepare(
      `SELECT b.*, c.name AS category_name, c.color AS category_color,
        (SELECT COALESCE(SUM(t.amount_minor), 0)
           FROM transactions t
           LEFT JOIN finance_categories inner_c ON inner_c.id = t.category_id
          WHERE t.kind = 'expense'
            AND t.occurred_on BETWEEN ? AND ?
            AND (b.category_id IS NULL OR t.category_id = b.category_id OR inner_c.parent_id = b.category_id)
        ) AS spent
       FROM budgets b
       LEFT JOIN finance_categories c ON c.id = b.category_id
       WHERE b.month = ?
       ORDER BY b.category_id IS NOT NULL, c.name COLLATE NOCASE`
    )
    .all(bounds.from, bounds.to, month);
  return rows.map(mapBudget);
}

function goalList(db) {
  return db
    .prepare('SELECT * FROM goals WHERE archived = 0 ORDER BY due_date IS NULL, due_date, id DESC')
    .all()
    .map(mapGoal);
}

function categoryList(db) {
  const rows = db
    .prepare(
      `SELECT c.*, p.name AS parent_name,
        (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id) AS usage,
        (SELECT COUNT(*) FROM finance_categories child WHERE child.parent_id = c.id) AS children
       FROM finance_categories c
       LEFT JOIN finance_categories p ON p.id = c.parent_id
       ORDER BY c.kind DESC, c.name COLLATE NOCASE`
    )
    .all();
  return rows.map(mapCategory);
}

function methodList(db) {
  return db
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM transactions t WHERE t.payment_method_id = m.id) AS usage
       FROM payment_methods m ORDER BY m.archived, m.name COLLATE NOCASE`
    )
    .all()
    .map(mapMethod);
}

function recurringList(db) {
  return db.prepare(`${recurringSelect()} ORDER BY r.active DESC, r.next_run ASC`).all().map(mapRecurring);
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

module.exports = function registerFinanceRoutes(router, db) {
  // ---------- categories & payment methods ----------
  router.get('/api/finance/meta', () => ({
    categories: categoryList(db),
    methods: methodList(db),
    goals: goalList(db),
    budgets: budgetStatus(db, currentMonth()),
  }));

  router.get('/api/finance/categories', () => ({ items: categoryList(db) }));

  router.post('/api/finance/categories', ({ body }) => {
    const input = categoryFields(body);
    if (input.parent_id) {
      const parent = db.prepare('SELECT id, kind, parent_id FROM finance_categories WHERE id = ?').get(input.parent_id);
      if (!parent) throw new HttpError(400, 'Parent category not found');
      if (parent.kind !== input.kind) throw new HttpError(400, 'Parent category has a different type');
      if (parent.parent_id) throw new HttpError(400, 'Categories can only be nested one level deep');
    }
    const exists = db
      .prepare(
        'SELECT id FROM finance_categories WHERE kind = ? AND lower(name) = lower(?) AND IFNULL(parent_id, 0) = IFNULL(?, 0)'
      )
      .get(input.kind, input.name, input.parent_id);
    if (exists) throw new HttpError(409, 'A category with that name already exists');
    const info = db
      .prepare(
        'INSERT INTO finance_categories (name, kind, parent_id, color, icon, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(input.name, input.kind, input.parent_id, input.color, input.icon, input.archived ? 1 : 0, nowIso());
    logActivity(db, 'finance', 'category_created', `Added category ${input.name}`);
    return { status: 201, data: categoryList(db).find((c) => c.id === Number(info.lastInsertRowid)) };
  });

  router.put('/api/finance/categories/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM finance_categories WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Category not found');
    const input = categoryFields(body, existing);
    if (input.kind !== existing.kind) {
      const used = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE category_id = ?').get(id).n;
      if (used) throw new HttpError(409, 'A category that already has transactions cannot change type');
      const childUsed = db
        .prepare('SELECT COUNT(*) AS n FROM finance_categories WHERE parent_id = ? AND kind != ?')
        .get(id, input.kind).n;
      if (childUsed) throw new HttpError(409, 'Subcategories still use the old type');
    }
    if (input.parent_id) {
      if (input.parent_id === id) throw new HttpError(400, 'A category cannot be its own parent');
      const parent = db.prepare('SELECT id, kind, parent_id FROM finance_categories WHERE id = ?').get(input.parent_id);
      if (!parent) throw new HttpError(400, 'Parent category not found');
      if (parent.parent_id) throw new HttpError(400, 'Categories can only be nested one level deep');
      if (parent.kind !== input.kind) throw new HttpError(400, 'Parent category has a different type');
    }
    const exists = db
      .prepare(
        'SELECT id FROM finance_categories WHERE kind = ? AND lower(name) = lower(?) AND IFNULL(parent_id, 0) = IFNULL(?, 0) AND id != ?'
      )
      .get(input.kind, input.name, input.parent_id, id);
    if (exists) throw new HttpError(409, 'A category with that name already exists');
    db.prepare(
      'UPDATE finance_categories SET name = ?, kind = ?, parent_id = ?, color = ?, icon = ?, archived = ? WHERE id = ?'
    ).run(input.name, input.kind, input.parent_id, input.color, input.icon, input.archived ? 1 : 0, id);
    return categoryList(db).find((c) => c.id === id);
  });

  router.delete('/api/finance/categories/:id', ({ params }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM finance_categories WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Category not found');
    const used = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE category_id = ?').get(id).n;
    const children = db.prepare('SELECT COUNT(*) AS n FROM finance_categories WHERE parent_id = ?').get(id).n;
    if (used || children) {
      throw new HttpError(409, 'This category is in use. Archive it instead so old transactions stay intact.');
    }
    db.prepare('DELETE FROM finance_categories WHERE id = ?').run(id);
    logActivity(db, 'finance', 'category_deleted', `Deleted category ${existing.name}`);
    return { status: 204 };
  });

  router.get('/api/finance/methods', () => ({ items: methodList(db) }));

  router.post('/api/finance/methods', ({ body }) => {
    const name = text(body.name, 'name', { required: true, max: 40 });
    const exists = db.prepare('SELECT id FROM payment_methods WHERE lower(name) = lower(?)').get(name);
    if (exists) throw new HttpError(409, 'That payment method already exists');
    const info = db.prepare('INSERT INTO payment_methods (name, archived, created_at) VALUES (?, 0, ?)').run(name, nowIso());
    return { status: 201, data: methodList(db).find((m) => m.id === Number(info.lastInsertRowid)) };
  });

  router.put('/api/finance/methods/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Payment method not found');
    const name = body.name === undefined ? existing.name : text(body.name, 'name', { required: true, max: 40 });
    const archived = body.archived === undefined ? Boolean(existing.archived) : Boolean(body.archived);
    const duplicate = db
      .prepare('SELECT id FROM payment_methods WHERE lower(name) = lower(?) AND id != ?')
      .get(name, id);
    if (duplicate) throw new HttpError(409, 'That payment method already exists');
    db.prepare('UPDATE payment_methods SET name = ?, archived = ? WHERE id = ?').run(name, archived ? 1 : 0, id);
    return methodList(db).find((m) => m.id === id);
  });

  router.delete('/api/finance/methods/:id', ({ params }) => {
    const id = parseId(params.id);
    const used = db.prepare('SELECT COUNT(*) AS n FROM transactions WHERE payment_method_id = ?').get(id).n;
    const recurring = db.prepare('SELECT COUNT(*) AS n FROM recurring_rules WHERE payment_method_id = ?').get(id).n;
    if (used || recurring) throw new HttpError(409, 'This method is in use. Archive it instead.');
    db.prepare('DELETE FROM payment_methods WHERE id = ?').run(id);
    return { status: 204 };
  });

  // ---------- transactions ----------
  router.get('/api/transactions', ({ query }) => {
    processRecurring(db);
    const { where, params, from, to } = buildTxFilter(db, query);
    const limit = intParam(query.get('limit'), 300, { min: 1, max: 2000 });
    const offset = intParam(query.get('offset'), 0, { min: 0, max: 100000 });
    const rows = db
      .prepare(`${TX_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.occurred_on DESC, t.id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    const totals = totalsFor(db, where, params);
    return { items: rows.map(mapTransaction), total: totals.count, totals, from, to, limit, offset };
  });

  router.get('/api/transactions/:id', ({ params }) => {
    const id = parseId(params.id);
    const row = db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(id);
    if (!row) throw new HttpError(404, 'Transaction not found');
    return mapTransaction(row);
  });

  router.post('/api/transactions', ({ body }) => {
    const input = transactionFields(body);
    if (!input.occurred_on) throw new HttpError(400, 'occurred_on is required');
    const categoryId = resolveCategory(db, input.category_id, input.kind);
    const methodId = resolveMethod(db, input.payment_method_id);
    const taskId = resolveTask(db, input.task_id);
    const clientId = input.client_id;

    if (clientId) {
      const existing = db.prepare('SELECT id FROM transactions WHERE client_id = ?').get(clientId);
      if (existing) {
        return {
          status: 201,
          data: mapTransaction(db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(existing.id)),
        };
      }
    }
    const now = nowIso();
    const info = db
      .prepare(
        `INSERT INTO transactions
          (kind, amount_minor, title, category_id, payment_method_id, occurred_on, note, task_id, client_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.kind,
        input.amount_minor,
        input.title,
        categoryId,
        methodId,
        input.occurred_on,
        input.note,
        taskId,
        clientId,
        now,
        now
      );
    const id = Number(info.lastInsertRowid);
    logActivity(db, 'finance', input.kind === 'income' ? 'income_added' : 'expense_added', clampText(input.title, 120), id);
    return { status: 201, data: mapTransaction(db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(id)) };
  });

  const updateTransaction = ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Transaction not found');
    const input = transactionFields(body, existing);
    const categoryId = resolveCategory(db, input.category_id, input.kind);
    const methodId = resolveMethod(db, input.payment_method_id);
    const taskId = resolveTask(db, input.task_id);
    db.prepare(
      `UPDATE transactions SET kind = ?, amount_minor = ?, title = ?, category_id = ?, payment_method_id = ?,
        occurred_on = ?, note = ?, task_id = ?, updated_at = ? WHERE id = ?`
    ).run(
      input.kind,
      input.amount_minor,
      input.title,
      categoryId,
      methodId,
      input.occurred_on,
      input.note,
      taskId,
      nowIso(),
      id
    );
    logActivity(db, 'finance', 'transaction_updated', clampText(input.title, 120), id);
    return mapTransaction(db.prepare(`${TX_SELECT} WHERE t.id = ?`).get(id));
  };

  router.put('/api/transactions/:id', updateTransaction);
  router.patch('/api/transactions/:id', updateTransaction);

  router.delete('/api/transactions/:id', ({ params }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM transactions WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Transaction not found');
    db.prepare('DELETE FROM transactions WHERE id = ?').run(id);
    logActivity(db, 'finance', 'transaction_deleted', clampText(existing.title, 120), id);
    return { status: 204 };
  });

  // ---------- summary ----------
  router.get('/api/finance/summary', ({ query }) => {
    processRecurring(db);
    const { from, to } = rangeFromQuery(query);
    const where = ['t.occurred_on >= ?', 't.occurred_on <= ?'];
    const params = [from, to];
    const totals = totalsFor(db, where, params);

    const byCategory = db
      .prepare(
        `SELECT c.id, c.name, c.color, COALESCE(SUM(t.amount_minor), 0) AS total, COUNT(*) AS count
         FROM transactions t
         LEFT JOIN finance_categories c ON c.id = t.category_id
         WHERE t.kind = 'expense' AND t.occurred_on BETWEEN ? AND ?
         GROUP BY c.id ORDER BY total DESC`
      )
      .all(from, to)
      .map((r) => ({
        id: r.id,
        name: r.name || 'Uncategorised',
        color: r.color || '#7a8494',
        total_minor: Number(r.total),
        total: minorToNumber(r.total),
        count: Number(r.count),
      }));

    const byIncomeCategory = db
      .prepare(
        `SELECT c.id, c.name, c.color, COALESCE(SUM(t.amount_minor), 0) AS total, COUNT(*) AS count
         FROM transactions t
         LEFT JOIN finance_categories c ON c.id = t.category_id
         WHERE t.kind = 'income' AND t.occurred_on BETWEEN ? AND ?
         GROUP BY c.id ORDER BY total DESC`
      )
      .all(from, to)
      .map((r) => ({
        id: r.id,
        name: r.name || 'Uncategorised',
        color: r.color || '#7a8494',
        total_minor: Number(r.total),
        total: minorToNumber(r.total),
        count: Number(r.count),
      }));

    const byMethod = db
      .prepare(
        `SELECT p.id, COALESCE(p.name, 'No method') AS name, COALESCE(SUM(t.amount_minor), 0) AS total, COUNT(*) AS count
         FROM transactions t LEFT JOIN payment_methods p ON p.id = t.payment_method_id
         WHERE t.kind = 'expense' AND t.occurred_on BETWEEN ? AND ?
         GROUP BY p.id ORDER BY total DESC`
      )
      .all(from, to)
      .map((r) => ({ id: r.id, name: r.name, total_minor: Number(r.total), total: minorToNumber(r.total), count: Number(r.count) }));

    const daily = db
      .prepare(
        `SELECT occurred_on,
          COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expense
         FROM transactions WHERE occurred_on BETWEEN ? AND ?
         GROUP BY occurred_on ORDER BY occurred_on`
      )
      .all(from, to)
      .map((r) => ({
        date: r.occurred_on,
        income: minorToNumber(r.income),
        expense: minorToNumber(r.expense),
      }));

    const endMonth = String(to).slice(0, 7);
    const months = monthRange(endMonth, 6);
    const monthRows = db
      .prepare(
        `SELECT substr(occurred_on, 1, 7) AS month,
          COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expense
         FROM transactions WHERE occurred_on BETWEEN ? AND ?
         GROUP BY month`
      )
      .all(`${months[0]}-01`, monthBounds(endMonth).to);
    const monthMap = new Map(monthRows.map((r) => [r.month, r]));
    const monthly = months.map((m) => ({
      month: m,
      income: minorToNumber(monthMap.get(m)?.income || 0),
      expense: minorToNumber(monthMap.get(m)?.expense || 0),
    }));

    // Previous period of the same number of days for an honest comparison.
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    const prevToDate = new Date(Date.parse(from) - 86_400_000);
    const prevFromDate = new Date(prevToDate.getTime() - (days - 1) * 86_400_000);
    const prevFrom = `${prevFromDate.getFullYear()}-${String(prevFromDate.getMonth() + 1).padStart(2, '0')}-${String(prevFromDate.getDate()).padStart(2, '0')}`;
    const prevTo = `${prevToDate.getFullYear()}-${String(prevToDate.getMonth() + 1).padStart(2, '0')}-${String(prevToDate.getDate()).padStart(2, '0')}`;
    const previous = totalsFor(db, ['t.occurred_on >= ?', 't.occurred_on <= ?'], [prevFrom, prevTo]);

    const budgets = budgetStatus(db, endMonth);
    const settings = getSettings(db);

    return {
      from,
      to,
      totals: {
        income: minorToNumber(totals.income),
        expense: minorToNumber(totals.expense),
        net: minorToNumber(totals.net),
        count: totals.count,
      },
      previous: {
        from: prevFrom,
        to: prevTo,
        income: minorToNumber(previous.income),
        expense: minorToNumber(previous.expense),
        net: minorToNumber(previous.net),
        count: previous.count,
      },
      savingsRate: totals.income > 0 ? Math.round((totals.net / totals.income) * 100) : null,
      byCategory,
      byIncomeCategory,
      byMethod,
      daily,
      monthly,
      budgets,
      goals: goalList(db),
      currency: settings.currency_code,
    };
  });

  // ---------- budgets ----------
  router.get('/api/budgets', ({ query }) => {
    const month = validateMonth(query.get('month') || currentMonth(), 'month');
    return { month, items: budgetStatus(db, month) };
  });

  router.post('/api/budgets', ({ body }) => {
    const input = budgetFields(body);
    if (input.category_id) {
      const category = db.prepare('SELECT kind FROM finance_categories WHERE id = ?').get(input.category_id);
      if (!category) throw new HttpError(400, 'Category not found');
      if (category.kind !== 'expense') throw new HttpError(400, 'Budgets can only track expense categories');
    }
    const existing = db
      .prepare('SELECT id FROM budgets WHERE month = ? AND IFNULL(category_id, 0) = IFNULL(?, 0)')
      .get(input.month, input.category_id);
    if (existing) {
      db.prepare('UPDATE budgets SET limit_minor = ?, updated_at = ? WHERE id = ?').run(
        input.limit_minor,
        nowIso(),
        existing.id
      );
    } else {
      db.prepare('INSERT INTO budgets (month, category_id, limit_minor, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(
        input.month,
        input.category_id,
        input.limit_minor,
        nowIso(),
        nowIso()
      );
    }
    logActivity(db, 'finance', 'budget_saved', `Budget updated for ${input.month}`);
    return { status: 201, data: budgetStatus(db, input.month) };
  });

  router.put('/api/budgets/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM budgets WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Budget not found');
    const input = budgetFields(body, existing);
    if (input.category_id) {
      const category = db.prepare('SELECT kind FROM finance_categories WHERE id = ?').get(input.category_id);
      if (!category) throw new HttpError(400, 'Category not found');
      if (category.kind !== 'expense') throw new HttpError(400, 'Budgets can only track expense categories');
    }
    const duplicate = db
      .prepare('SELECT id FROM budgets WHERE month = ? AND IFNULL(category_id, 0) = IFNULL(?, 0) AND id != ?')
      .get(input.month, input.category_id, id);
    if (duplicate) throw new HttpError(409, 'A budget for that category and month already exists');
    db.prepare('UPDATE budgets SET month = ?, category_id = ?, limit_minor = ?, updated_at = ? WHERE id = ?').run(
      input.month,
      input.category_id,
      input.limit_minor,
      nowIso(),
      id
    );
    return budgetStatus(db, input.month).find((b) => b.id === id);
  });

  router.delete('/api/budgets/:id', ({ params }) => {
    const id = parseId(params.id);
    const info = db.prepare('DELETE FROM budgets WHERE id = ?').run(id);
    if (!info.changes) throw new HttpError(404, 'Budget not found');
    return { status: 204 };
  });

  // ---------- goals ----------
  router.get('/api/goals', () => ({ items: goalList(db) }));

  router.post('/api/goals', ({ body }) => {
    const input = goalFields(body);
    if (!input.name) throw new HttpError(400, 'name is required');
    const now = nowIso();
    const info = db
      .prepare(
        'INSERT INTO goals (name, target_minor, saved_minor, due_date, color, note, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(input.name, input.target_minor, input.saved_minor, input.due_date, input.color, input.note, input.archived ? 1 : 0, now, now);
    logActivity(db, 'finance', 'goal_created', `Goal: ${input.name}`);
    return { status: 201, data: mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(info.lastInsertRowid))) };
  });

  router.put('/api/goals/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Goal not found');
    const input = goalFields(body, existing);
    db.prepare(
      'UPDATE goals SET name = ?, target_minor = ?, saved_minor = ?, due_date = ?, color = ?, note = ?, archived = ?, updated_at = ? WHERE id = ?'
    ).run(
      input.name,
      input.target_minor,
      input.saved_minor,
      input.due_date,
      input.color,
      input.note,
      input.archived ? 1 : 0,
      nowIso(),
      id
    );
    return mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(id));
  });

  router.post('/api/goals/:id/contribute', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Goal not found');
    const amount = amountToMinor(body.amount, { field: 'amount' });
    db.prepare('UPDATE goals SET saved_minor = saved_minor + ?, updated_at = ? WHERE id = ?').run(amount, nowIso(), id);
    logActivity(db, 'finance', 'goal_funded', `Added savings to ${existing.name}`);
    return mapGoal(db.prepare('SELECT * FROM goals WHERE id = ?').get(id));
  });

  router.delete('/api/goals/:id', ({ params }) => {
    const id = parseId(params.id);
    const info = db.prepare('DELETE FROM goals WHERE id = ?').run(id);
    if (!info.changes) throw new HttpError(404, 'Goal not found');
    return { status: 204 };
  });

  // ---------- recurring transactions ----------
  router.get('/api/recurring', () => {
    processRecurring(db);
    return { items: recurringList(db) };
  });

  router.post('/api/recurring', ({ body }) => {
    const input = recurringFields(body);
    if (!input.title) throw new HttpError(400, 'title is required');
    if (!input.next_run) throw new HttpError(400, 'next_run is required');
    const categoryId = resolveCategory(db, input.category_id, input.kind);
    const methodId = resolveMethod(db, input.payment_method_id);
    const now = nowIso();
    const info = db
      .prepare(
        `INSERT INTO recurring_rules
          (kind, amount_minor, title, category_id, payment_method_id, note, frequency, next_run, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.kind,
        input.amount_minor,
        input.title,
        categoryId,
        methodId,
        input.note,
        input.frequency,
        input.next_run,
        input.active ? 1 : 0,
        now,
        now
      );
    logActivity(db, 'finance', 'recurring_created', `Recurring: ${input.title}`);
    return { status: 201, data: mapRecurring(db.prepare(`${recurringSelect()} WHERE r.id = ?`).get(Number(info.lastInsertRowid))) };
  });

  router.put('/api/recurring/:id', ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM recurring_rules WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Recurring transaction not found');
    const input = recurringFields(body, existing);
    const categoryId = resolveCategory(db, input.category_id, input.kind);
    const methodId = resolveMethod(db, input.payment_method_id);
    db.prepare(
      `UPDATE recurring_rules SET kind = ?, amount_minor = ?, title = ?, category_id = ?, payment_method_id = ?,
        note = ?, frequency = ?, next_run = ?, active = ?, updated_at = ? WHERE id = ?`
    ).run(
      input.kind,
      input.amount_minor,
      input.title,
      categoryId,
      methodId,
      input.note,
      input.frequency,
      input.next_run,
      input.active ? 1 : 0,
      nowIso(),
      id
    );
    return mapRecurring(db.prepare(`${recurringSelect()} WHERE r.id = ?`).get(id));
  });

  router.post('/api/recurring/:id/run', ({ params }) => {
    const id = parseId(params.id);
    const rule = db.prepare('SELECT * FROM recurring_rules WHERE id = ?').get(id);
    if (!rule) throw new HttpError(404, 'Recurring transaction not found');
    const today = localDate();
    const now = nowIso();
    db.prepare(
      `INSERT INTO transactions (kind, amount_minor, title, category_id, payment_method_id, occurred_on, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(rule.kind, rule.amount_minor, rule.title, rule.category_id, rule.payment_method_id, today, rule.note || '', now, now);
    let next = rule.next_run <= today ? nextOccurrence(today, rule.frequency) : rule.next_run;
    if (!next) next = rule.next_run;
    db.prepare('UPDATE recurring_rules SET next_run = ?, last_run = ?, updated_at = ? WHERE id = ?').run(
      next,
      today,
      now,
      id
    );
    logActivity(db, 'finance', 'recurring_run', `Posted ${rule.title} manually`);
    return { ok: true, next_run: next };
  });

  router.delete('/api/recurring/:id', ({ params }) => {
    const id = parseId(params.id);
    const info = db.prepare('DELETE FROM recurring_rules WHERE id = ?').run(id);
    if (!info.changes) throw new HttpError(404, 'Recurring transaction not found');
    return { status: 204 };
  });

  // ---------- CSV export ----------
  router.get('/api/finance/export.csv', ({ query }) => {
    const { where, params } = buildTxFilter(db, query);
    const rows = db
      .prepare(`${TX_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.occurred_on DESC, t.id DESC LIMIT 20000`)
      .all(...params);
    const settings = getSettings(db);
    const header = ['Date', 'Type', 'Title', 'Category', 'Payment method', 'Amount', `Currency`, 'Note'];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.occurred_on,
          r.kind,
          csvEscape(r.title),
          csvEscape(r.category_name || ''),
          csvEscape(r.payment_method_name || ''),
          (r.amount_minor / 100).toFixed(2),
          csvEscape(settings.currency_code || 'NPR'),
          csvEscape(r.note || ''),
        ].join(',')
      );
    }
    const body = '\uFEFF' + lines.join('\r\n');
    return {
      download: {
        filename: `campusdesk-transactions-${localDate()}.csv`,
        contentType: 'text/csv; charset=utf-8',
        body,
      },
    };
  });

  return { processRecurring, budgetStatus, categoryList, methodList };
};

// Reused by the dashboard and notification endpoints.
module.exports.processRecurring = processRecurring;
module.exports.budgetStatus = budgetStatus;
module.exports.goalList = goalList;
module.exports.categoryList = categoryList;
module.exports.methodList = methodList;
