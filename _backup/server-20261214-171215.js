// ============================================================
// CampusDesk backend
// ------------------------------------------------------------
// A tiny REST API built with ONLY Node's built-in modules:
//   - node:http    -> the web server
//   - node:sqlite  -> the SQL database (needs Node 22.13+)
//   - node:fs/path -> serving the frontend files
//
// Concepts you'll learn here:
//   1. HTTP methods (GET / POST / PUT / DELETE) = CRUD
//   2. Routing (matching a URL to a function)
//   3. JSON request/response bodies + status codes
//   4. SQL tables, queries, and prepared statements
//   5. Validation (never trust data from the browser!)
// ============================================================

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- 1. DATABASE ----------
// The whole database lives in one file: data.db
const db = new DatabaseSync(path.join(__dirname, 'data.db'));

// "IF NOT EXISTS" makes this safe to run every time the server starts.
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT    NOT NULL,
    subject     TEXT    NOT NULL DEFAULT 'General',
    priority    TEXT    NOT NULL DEFAULT 'medium'
                CHECK (priority IN ('low', 'medium', 'high')),
    due_date    TEXT,                       -- ISO date: YYYY-MM-DD
    done        INTEGER NOT NULL DEFAULT 0, -- SQLite has no boolean: 0 or 1
    repeat      TEXT    NOT NULL DEFAULT 'none'
                CHECK (repeat IN ('none', 'daily')),
    done_on     TEXT,                       -- the day it was ticked (YYYY-MM-DD)
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS expenses (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT    NOT NULL,
    amount      REAL    NOT NULL CHECK (amount > 0),
    category    TEXT    NOT NULL DEFAULT 'Other',
    spent_on    TEXT    NOT NULL,           -- ISO date: YYYY-MM-DD
    note        TEXT    NOT NULL DEFAULT '',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  );
`);

// ---------- 1b. MIGRATION ----------
// If you already have a data.db from an older version, it won't have the new
// columns. "CREATE TABLE IF NOT EXISTS" doesn't change existing tables, so we
// check the table's columns and add whatever is missing with ALTER TABLE.
{
  const columns = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
  if (!columns.includes('repeat')) {
    db.exec("ALTER TABLE tasks ADD COLUMN repeat TEXT NOT NULL DEFAULT 'none'");
  }
  if (!columns.includes('done_on')) {
    db.exec('ALTER TABLE tasks ADD COLUMN done_on TEXT');
  }
}

// Today's date as YYYY-MM-DD in the server's LOCAL time zone
// (toISOString() would give the UTC date, which is wrong for Nepal near midnight).
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Daily tasks: if one was ticked on an earlier day, untick it so it can be
// ticked again today. Called whenever the app asks for tasks.
function resetRepeating() {
  db.prepare(
    `UPDATE tasks SET done = 0, done_on = NULL
     WHERE repeat = 'daily' AND done = 1 AND (done_on IS NULL OR done_on < ?)`
  ).run(localDate());
}

// Add a few sample rows the first time so the app doesn't look empty.
if (db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n === 0) {
  const today = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const plusDays = (d) => {
    const x = new Date(today);
    x.setDate(x.getDate() + d);
    // Build the date from LOCAL parts (toISOString would give the UTC date)
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  };
  const insTask = db.prepare(
    'INSERT INTO tasks (title, subject, priority, due_date) VALUES (?, ?, ?, ?)'
  );
  insTask.run('Finish C programming lab report', 'Programming', 'high', plusDays(2));
  insTask.run('Revise digital logic chapter 3', 'Digital Logic', 'medium', plusDays(5));
  insTask.run('Watch HTML & CSS crash course', 'Web Dev', 'low', plusDays(7));
  db.prepare("INSERT INTO tasks (title, subject, priority, repeat) VALUES (?, ?, 'medium', 'daily')")
    .run('Practice coding for 30 minutes', 'Programming');

  const insExp = db.prepare(
    'INSERT INTO expenses (title, amount, category, spent_on, note) VALUES (?, ?, ?, ?, ?)'
  );
  insExp.run('Lunch at canteen', 180, 'Food', plusDays(0), '');
  insExp.run('Internet recharge', 999, 'Bills', plusDays(-3), 'Monthly pack');
  insExp.run('Bus fare', 60, 'Transport', plusDays(-1), '');
}

// ---------- 2. VALIDATION HELPERS ----------
// The browser can send ANYTHING (including bad data from a hacker),
// so the server must check every field before touching the database.

const PRIORITIES = ['low', 'medium', 'high'];
const REPEATS = ['none', 'daily'];
const CATEGORIES = ['Food', 'Transport', 'Bills', 'Books', 'Fun', 'Health', 'Other'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanText(value, field, { max = 120, required = true } = {}) {
  const text = String(value ?? '').trim();
  if (required && !text) throw new HttpError(400, `${field} is required`);
  if (text.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return text;
}

function cleanDate(value, field, { required = false } = {}) {
  if (value === null || value === undefined || value === '') {
    if (required) throw new HttpError(400, `${field} is required`);
    return null;
  }
  if (!DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
    throw new HttpError(400, `${field} must be a valid date (YYYY-MM-DD)`);
  }
  return value;
}

function validateTask(body) {
  const priority = body.priority ?? 'medium';
  if (!PRIORITIES.includes(priority)) throw new HttpError(400, 'priority must be low, medium or high');
  const repeat = body.repeat ?? 'none';
  if (!REPEATS.includes(repeat)) throw new HttpError(400, 'repeat must be none or daily');
  return {
    title: cleanText(body.title, 'title'),
    subject: cleanText(body.subject || 'General', 'subject', { max: 40 }),
    priority,
    due_date: cleanDate(body.due_date, 'due_date'),
    done: body.done ? 1 : 0,
    repeat,
  };
}

function validateExpense(body) {
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new HttpError(400, 'amount must be a number greater than 0');
  if (amount > 100000000) throw new HttpError(400, 'amount is too large');
  const category = body.category ?? 'Other';
  if (!CATEGORIES.includes(category)) throw new HttpError(400, `category must be one of: ${CATEGORIES.join(', ')}`);
  return {
    title: cleanText(body.title, 'title'),
    amount: Math.round(amount * 100) / 100, // keep 2 decimal places
    category,
    spent_on: cleanDate(body.spent_on, 'spent_on', { required: true }),
    note: cleanText(body.note, 'note', { max: 200, required: false }),
  };
}

// ---------- 3. API ROUTE HANDLERS ----------
// Each handler receives: { query, body, id } and returns data (or throws HttpError).
// "?" placeholders in SQL are "prepared statements": they stop SQL injection attacks.

const api = {
  // ----- TASKS -----
  'GET /api/tasks': ({ query }) => {
    resetRepeating(); // new day? untick yesterday's daily tasks first
    const where = [];
    const params = [];
    if (query.get('status') === 'open') where.push('done = 0');
    if (query.get('status') === 'done') where.push('done = 1');
    if (query.get('subject')) {
      where.push('subject = ?');
      params.push(query.get('subject'));
    }
    const sql = `
      SELECT * FROM tasks
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY done ASC,
               CASE WHEN due_date IS NULL THEN 1 ELSE 0 END,
               due_date ASC,
               id DESC`;
    return db.prepare(sql).all(...params);
  },

  'POST /api/tasks': ({ body }) => {
    const t = validateTask(body);
    const info = db
      .prepare('INSERT INTO tasks (title, subject, priority, due_date, done, repeat, done_on) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(t.title, t.subject, t.priority, t.due_date, t.done, t.repeat, t.done ? localDate() : null);
    return { status: 201, data: db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid) };
  },

  'PUT /api/tasks/:id': ({ id, body }) => {
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Task not found');
    // Merge: fields not sent keep their old value (lets us toggle "done" alone).
    const t = validateTask({ ...existing, ...body });
    // Remember WHICH DAY it was ticked (keep the old day if it was already done).
    const doneOn = !t.done ? null : existing.done ? existing.done_on || localDate() : localDate();
    db.prepare('UPDATE tasks SET title=?, subject=?, priority=?, due_date=?, done=?, repeat=?, done_on=? WHERE id=?').run(
      t.title, t.subject, t.priority, t.due_date, t.done, t.repeat, doneOn, id
    );
    return db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  },

  'DELETE /api/tasks/:id': ({ id }) => {
    const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (info.changes === 0) throw new HttpError(404, 'Task not found');
    return { status: 204 };
  },

  // ----- EXPENSES -----
  'GET /api/expenses': ({ query }) => {
    const where = [];
    const params = [];
    if (query.get('category')) {
      where.push('category = ?');
      params.push(query.get('category'));
    }
    if (query.get('month')) {
      // month looks like "2026-12"
      where.push("strftime('%Y-%m', spent_on) = ?");
      params.push(query.get('month'));
    }
    const sql = `
      SELECT * FROM expenses
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY spent_on DESC, id DESC`;
    return db.prepare(sql).all(...params);
  },

  'POST /api/expenses': ({ body }) => {
    const e = validateExpense(body);
    const info = db
      .prepare('INSERT INTO expenses (title, amount, category, spent_on, note) VALUES (?, ?, ?, ?, ?)')
      .run(e.title, e.amount, e.category, e.spent_on, e.note);
    return { status: 201, data: db.prepare('SELECT * FROM expenses WHERE id = ?').get(info.lastInsertRowid) };
  },

  'PUT /api/expenses/:id': ({ id, body }) => {
    const existing = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Expense not found');
    const e = validateExpense({ ...existing, ...body });
    db.prepare('UPDATE expenses SET title=?, amount=?, category=?, spent_on=?, note=? WHERE id=?').run(
      e.title, e.amount, e.category, e.spent_on, e.note, id
    );
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  },

  'DELETE /api/expenses/:id': ({ id }) => {
    const info = db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
    if (info.changes === 0) throw new HttpError(404, 'Expense not found');
    return { status: 204 };
  },

  // ----- SUMMARY (uses SQL GROUP BY + SUM) -----
  'GET /api/summary': ({ query }) => {
    resetRepeating();
    const month = query.get('month') || localDate().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, 'month must look like 2026-12');

    const byCategory = db
      .prepare(
        `SELECT category, ROUND(SUM(amount), 2) AS total, COUNT(*) AS count
         FROM expenses
         WHERE strftime('%Y-%m', spent_on) = ?
         GROUP BY category
         ORDER BY total DESC`
      )
      .all(month);

    const total = byCategory.reduce((sum, row) => sum + row.total, 0);

    const lastSix = db
      .prepare(
        `SELECT strftime('%Y-%m', spent_on) AS month, ROUND(SUM(amount), 2) AS total
         FROM expenses
         GROUP BY month
         ORDER BY month DESC
         LIMIT 6`
      )
      .all()
      .reverse();

    const taskStats = db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(done), 0) AS done
         FROM tasks`
      )
      .get();

    return { month, total: Math.round(total * 100) / 100, byCategory, lastSix, tasks: taskStats };
  },

  // Lets the frontend know the allowed dropdown values (one source of truth).
  'GET /api/meta': () => ({ categories: CATEGORIES, priorities: PRIORITIES, repeats: REPEATS }),
};

// ---------- 4. ROUTER ----------
// Turns "PUT /api/tasks/7" into: handler 'PUT /api/tasks/:id' with id = 7.
function matchRoute(method, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const key of Object.keys(api)) {
    const [m, pattern] = key.split(' ');
    if (m !== method) continue;
    const pParts = pattern.split('/').filter(Boolean);
    if (pParts.length !== parts.length) continue;
    let id = null;
    let ok = true;
    for (let i = 0; i < pParts.length; i++) {
      if (pParts[i] === ':id') {
        if (!/^\d+$/.test(parts[i])) { ok = false; break; }
        id = Number(parts[i]);
      } else if (pParts[i] !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { handler: api[key], id };
  }
  return null;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) { // protect against huge uploads
        reject(new HttpError(413, 'Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not an object');
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Body must be valid JSON object'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  if (status === 204) {
    res.writeHead(204);
    return res.end();
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

// ---------- 5. STATIC FILES (the frontend) ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  // Security: resolve the path and make sure it stays inside /public
  // (blocks tricks like /../server.js)
  const filePath = path.normalize(path.join(PUBLIC_DIR, requested));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  fs.readFile(filePath, (err, content) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
    });
    res.end(content);
  });
}

// ---------- 6. THE SERVER ----------
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      const route = matchRoute(req.method, url.pathname);
      if (!route) throw new HttpError(404, 'API route not found');

      const body = ['POST', 'PUT'].includes(req.method) ? await readJsonBody(req) : {};
      const result = route.handler({ query: url.searchParams, body, id: route.id });

      // Handlers return either plain data (200) or { status, data }.
      if (result && typeof result === 'object' && 'status' in result) {
        return sendJson(res, result.status, result.data);
      }
      return sendJson(res, 200, result);
    }

    if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed');
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error(err); // real bug: log it, but don't leak details to the browser
    sendJson(res, 500, { error: 'Something went wrong on the server' });
  }
});

server.listen(PORT, () => {
  console.log(`CampusDesk running -> http://localhost:${PORT}`);
});
