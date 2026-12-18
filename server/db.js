'use strict';

/**
 * Database bootstrap and migrations.
 *
 * Safety rules:
 * - Migrations only ever ADD tables/columns/indexes. Existing rows are never
 *   dropped or rewritten destructively.
 * - A timestamped copy of data.db is written to _backups/ before migrating and
 *   on every server start. The ten most recent copies are kept.
 * - The legacy `expenses` table is copied into `transactions`; it stays on disk
 *   untouched so the original data can always be recovered.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { localDate, nowIso } = require('./util');

const DB_PATH = process.env.CAMPUSDESK_DB
  ? path.resolve(process.env.CAMPUSDESK_DB)
  : path.join(__dirname, '..', 'data.db');
const BACKUP_DIR = path.join(path.dirname(DB_PATH), '_backups');
const KEEP_BACKUPS = 10;

const DEFAULT_CATEGORIES = [
  // [name, kind, color, parent, icon]
  ['Food', 'expense', '#c2703d', null, 'utensils'],
  ['Transport', 'expense', '#4b7bec', null, 'bus'],
  ['Bills', 'expense', '#7c5cbf', null, 'receipt'],
  ['Books', 'expense', '#2f8f6b', null, 'book'],
  ['Fun', 'expense', '#c04b78', null, 'sparkles'],
  ['Health', 'expense', '#4f8f42', null, 'heart'],
  ['Rent', 'expense', '#8b6b4a', null, 'home'],
  ['Shopping', 'expense', '#b08a3e', null, 'bag'],
  ['Education', 'expense', '#3f7f95', null, 'graduation'],
  ['Other', 'expense', '#7a8494', null, 'dots'],
  ['Salary', 'income', '#2f8f6b', null, 'wallet'],
  ['Allowance', 'income', '#4b7bec', null, 'gift'],
  ['Freelance', 'income', '#7c5cbf', null, 'laptop'],
  ['Gift', 'income', '#c04b78', null, 'gift'],
  ['Other income', 'income', '#7a8494', null, 'dots'],
];

const DEFAULT_PAYMENT_METHODS = ['Cash', 'Bank transfer', 'Card', 'eSewa', 'Khalti', 'Wallet'];

const DEFAULT_SETTINGS = {
  profile_name: '',
  currency_code: 'NPR',
  currency_symbol: 'Rs',
  currency_locale: 'en-IN',
  week_start: '1',
  theme: 'system',
  notes_sort: 'updated',
  task_list: 'General',
};

function openDatabase() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  if (fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0) {
    backupDatabase();
  }

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');

  migrate(db);
  return db;
}

/** Make a consistent snapshot without copying an in-progress WAL file. */
function backupDatabase(tag = 'startup') {
  try {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    const target = path.join(BACKUP_DIR, `data-${stamp}-${tag}.db`);
    const probe = new DatabaseSync(DB_PATH);
    try {
      probe.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      probe.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    } finally {
      probe.close();
    }
    pruneBackups();
    return target;
  } catch (err) {
    console.warn('[db] could not create a backup:', err.message);
    return null;
  }
}

function pruneBackups() {
  try {
    const files = fs
      .readdirSync(BACKUP_DIR)
      .filter((f) => /^data-.*\.db$/.test(f))
      .map((f) => ({ f, t: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const old of files.slice(KEEP_BACKUPS)) {
      fs.unlinkSync(path.join(BACKUP_DIR, old.f));
    }
  } catch {
    /* backups are best effort */
  }
}

function columnNames(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function addColumn(db, table, name, sql) {
  if (!columnNames(db, table).includes(name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sql}`);
  }
}

function migrate(db) {
  const version = Number(db.prepare('PRAGMA user_version').get().user_version) || 0;
  if (version >= 1) {
    ensureSettings(db);
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    createLegacyTables(db);
    upgradeTasks(db);
    createSubtasks(db);
    createNotes(db);
    createFinance(db);
    createBudgets(db);
    createGoals(db);
    createRecurring(db);
    createActivity(db);
    createSettings(db);
    createIndexes(db);
    importLegacyExpenses(db);
    seedFinanceDefaults(db);
    seedSettings(db);
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  ensureSettings(db);
}

/** The two tables the first version shipped, kept for seamless upgrades. */
function createLegacyTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT    NOT NULL,
      subject     TEXT    NOT NULL DEFAULT 'General',
      priority    TEXT    NOT NULL DEFAULT 'medium'
                  CHECK (priority IN ('low', 'medium', 'high')),
      due_date    TEXT,
      done        INTEGER NOT NULL DEFAULT 0,
      repeat      TEXT    NOT NULL DEFAULT 'none'
                  CHECK (repeat IN ('none', 'daily')),
      done_on     TEXT,
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT    NOT NULL,
      amount      REAL    NOT NULL CHECK (amount > 0),
      category    TEXT    NOT NULL DEFAULT 'Other',
      spent_on    TEXT    NOT NULL,
      note        TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
    );
  `);
}

function upgradeTasks(db) {
  const cols = columnNames(db, 'tasks');
  addColumn(db, 'tasks', 'description', "TEXT NOT NULL DEFAULT ''");
  addColumn(db, 'tasks', 'status', "TEXT NOT NULL DEFAULT 'todo'");
  addColumn(db, 'tasks', 'completed_at', 'TEXT');
  addColumn(db, 'tasks', 'updated_at', 'TEXT');
  addColumn(db, 'tasks', 'reminder_at', 'TEXT');
  addColumn(db, 'tasks', 'tags', "TEXT NOT NULL DEFAULT '[]'");
  addColumn(db, 'tasks', 'sort_order', 'REAL NOT NULL DEFAULT 0');
  addColumn(db, 'tasks', 'note_id', 'INTEGER');
  addColumn(db, 'tasks', 'archived', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'tasks', 'client_id', 'TEXT');
  addColumn(db, 'tasks', 'repeat_rule', "TEXT NOT NULL DEFAULT 'none'");
  addColumn(db, 'tasks', 'deleted_at', 'TEXT');

  if (cols.includes('done')) {
    db.exec(`
      UPDATE tasks
      SET status = CASE WHEN done = 1 THEN 'done' ELSE 'todo' END
      WHERE status = 'todo' AND done = 1;
    `);
  }
  db.exec(`
    UPDATE tasks SET updated_at = COALESCE(created_at, '${nowIso()}')
    WHERE updated_at IS NULL;
    UPDATE tasks SET completed_at = COALESCE(done_on || 'T12:00:00', updated_at)
    WHERE done = 1 AND completed_at IS NULL;
    UPDATE tasks SET repeat_rule = 'daily' WHERE repeat = 'daily' AND repeat_rule = 'none';
    UPDATE tasks SET sort_order = id WHERE sort_order = 0;
  `);
}

function createSubtasks(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS subtasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id     INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      title       TEXT    NOT NULL,
      done        INTEGER NOT NULL DEFAULT 0,
      sort_order  REAL    NOT NULL DEFAULT 0,
      created_at  TEXT    NOT NULL
    );
  `);
}

function createNotes(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS notes (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT    NOT NULL DEFAULT '',
      content     TEXT    NOT NULL DEFAULT '',
      folder      TEXT    NOT NULL DEFAULT 'General',
      tags        TEXT    NOT NULL DEFAULT '[]',
      color       TEXT    NOT NULL DEFAULT 'default',
      pinned      INTEGER NOT NULL DEFAULT 0,
      favorite    INTEGER NOT NULL DEFAULT 0,
      archived    INTEGER NOT NULL DEFAULT 0,
      deleted_at  TEXT,
      client_id   TEXT,
      created_at  TEXT    NOT NULL,
      updated_at  TEXT    NOT NULL
    );
  `);
}

function createFinance(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS finance_categories (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT    NOT NULL,
      kind        TEXT    NOT NULL CHECK (kind IN ('expense', 'income')),
      parent_id   INTEGER REFERENCES finance_categories(id) ON DELETE SET NULL,
      color       TEXT    NOT NULL DEFAULT '#7a8494',
      icon        TEXT    NOT NULL DEFAULT 'dots',
      archived    INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT    NOT NULL,
      archived    INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      kind              TEXT    NOT NULL CHECK (kind IN ('expense', 'income')),
      amount_minor      INTEGER NOT NULL CHECK (amount_minor > 0),
      title             TEXT    NOT NULL,
      category_id       INTEGER REFERENCES finance_categories(id) ON DELETE SET NULL,
      payment_method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
      occurred_on       TEXT    NOT NULL,
      note              TEXT    NOT NULL DEFAULT '',
      task_id           INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      client_id         TEXT,
      created_at        TEXT    NOT NULL,
      updated_at        TEXT    NOT NULL
    );
  `);
}

function createBudgets(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS budgets (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      month        TEXT    NOT NULL,
      category_id  INTEGER REFERENCES finance_categories(id) ON DELETE CASCADE,
      limit_minor  INTEGER NOT NULL CHECK (limit_minor > 0),
      created_at   TEXT    NOT NULL,
      updated_at   TEXT    NOT NULL
    );
  `);
}

function createGoals(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS goals (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      name          TEXT    NOT NULL,
      target_minor  INTEGER NOT NULL CHECK (target_minor > 0),
      saved_minor   INTEGER NOT NULL DEFAULT 0 CHECK (saved_minor >= 0),
      due_date      TEXT,
      color         TEXT    NOT NULL DEFAULT '#0f5c4e',
      note          TEXT    NOT NULL DEFAULT '',
      archived      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT    NOT NULL,
      updated_at    TEXT    NOT NULL
    );
  `);
}

function createRecurring(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS recurring_rules (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      kind              TEXT    NOT NULL CHECK (kind IN ('expense', 'income')),
      amount_minor      INTEGER NOT NULL CHECK (amount_minor > 0),
      title             TEXT    NOT NULL,
      category_id       INTEGER REFERENCES finance_categories(id) ON DELETE SET NULL,
      payment_method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
      note              TEXT    NOT NULL DEFAULT '',
      frequency         TEXT    NOT NULL CHECK (frequency IN ('daily', 'weekdays', 'weekly', 'monthly', 'yearly')),
      next_run          TEXT    NOT NULL,
      last_run          TEXT,
      active            INTEGER NOT NULL DEFAULT 1,
      created_at        TEXT    NOT NULL,
      updated_at        TEXT    NOT NULL
    );
  `);
}

function createActivity(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      entity      TEXT    NOT NULL,
      entity_id   INTEGER,
      action      TEXT    NOT NULL,
      summary     TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL
    );
  `);
}

function createSettings(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function createIndexes(db) {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_completed ON tasks(completed_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_client ON tasks(client_id) WHERE client_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id, sort_order);

    CREATE INDEX IF NOT EXISTS idx_notes_updated ON notes(updated_at);
    CREATE INDEX IF NOT EXISTS idx_notes_deleted ON notes(deleted_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_client ON notes(client_id) WHERE client_id IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_categories_kind ON finance_categories(kind, archived);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_name
      ON finance_categories(kind, lower(name), IFNULL(parent_id, 0));
    CREATE UNIQUE INDEX IF NOT EXISTS idx_methods_name ON payment_methods(lower(name));

    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(occurred_on);
    CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category_id);
    CREATE INDEX IF NOT EXISTS idx_tx_kind ON transactions(kind, occurred_on);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tx_client ON transactions(client_id) WHERE client_id IS NOT NULL;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_unique
      ON budgets(month, IFNULL(category_id, 0));
    CREATE INDEX IF NOT EXISTS idx_activity_created ON activity(created_at);
    CREATE INDEX IF NOT EXISTS idx_recurring_next ON recurring_rules(active, next_run);
  `);
}

/**
 * Copy legacy expense rows into the new transactions table once.
 * The original rows stay in `expenses` forever.
 */
function importLegacyExpenses(db) {
  const already = db.prepare("SELECT value FROM settings WHERE key = 'legacy_expenses_imported'").get();
  if (already) return;
  const legacy = db.prepare('SELECT * FROM expenses ORDER BY id').all();
  if (!legacy.length) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('legacy_expenses_imported', '1')").run();
    return;
  }

  const findCat = db.prepare(
    'SELECT id FROM finance_categories WHERE kind = ? AND lower(name) = lower(?) AND parent_id IS NULL'
  );
  const insertCat = db.prepare(
    "INSERT INTO finance_categories (name, kind, color, icon, created_at) VALUES (?, 'expense', '#7a8494', 'dots', ?)"
  );
  const insertTx = db.prepare(
    `INSERT INTO transactions
      (kind, amount_minor, title, category_id, payment_method_id, occurred_on, note, created_at, updated_at)
     VALUES ('expense', ?, ?, ?, NULL, ?, ?, ?, ?)`
  );

  for (const row of legacy) {
    const categoryName = String(row.category || 'Other');
    let category = findCat.get('expense', categoryName);
    if (!category) {
      const info = insertCat.run(categoryName, row.created_at || nowIso());
      category = { id: Number(info.lastInsertRowid) };
    }
    const minor = Math.max(1, Math.round(Number(row.amount) * 100));
    insertTx.run(minor, String(row.title || 'Expense'), category.id, row.spent_on, row.note || '', row.created_at || nowIso(), nowIso());
  }

  db.prepare("INSERT INTO settings (key, value) VALUES ('legacy_expenses_imported', '1')").run();
}

function seedFinanceDefaults(db) {
  const catCount = db.prepare('SELECT COUNT(*) AS n FROM finance_categories').get().n;
  if (!catCount) {
    const insert = db.prepare(
      'INSERT INTO finance_categories (name, kind, color, icon, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const [name, kind, color, parent, icon] of DEFAULT_CATEGORIES) {
      insert.run(name, kind, color, icon, parent, nowIso());
    }
  }
  const methodCount = db.prepare('SELECT COUNT(*) AS n FROM payment_methods').get().n;
  if (!methodCount) {
    const insert = db.prepare('INSERT INTO payment_methods (name, created_at) VALUES (?, ?)');
    for (const name of DEFAULT_PAYMENT_METHODS) insert.run(name, nowIso());
  }
}

function seedSettings(db) {
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, value);
}

function ensureSettings(db) {
  seedSettings(db);
}

function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) settings[row.key] = row.value;
  return settings;
}

/** Write an activity entry without ever failing the request. */
function logActivity(db, entity, action, summary, entityId = null) {
  try {
    db.prepare('INSERT INTO activity (entity, entity_id, action, summary, created_at) VALUES (?, ?, ?, ?, ?)').run(
      entity,
      entityId === null ? null : Number(entityId),
      action,
      String(summary || '').slice(0, 200),
      nowIso()
    );
  } catch {
    /* logging is not critical */
  }
}

module.exports = {
  DB_PATH,
  BACKUP_DIR,
  openDatabase,
  backupDatabase,
  getSettings,
  logActivity,
  seedSettings,
  DEFAULT_SETTINGS,
  columnNames,
  localDate,
};
