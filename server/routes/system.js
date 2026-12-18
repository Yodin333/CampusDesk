'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { HttpError, localDate, nowIso, intParam } = require('../util');
const { settingsPatch, PRIORITIES, STATUSES, TASK_REPEATS, NOTE_COLORS, NOTE_SORTS, RECURRING_FREQUENCIES } = require('../validate');
const { getSettings, backupDatabase, seedSettings, BACKUP_DIR } = require('../db');
const { categoryList, methodList } = require('./finance');
const tasksRoutes = require('./tasks');
const notesRoutes = require('./notes');

const pkg = require(path.join(__dirname, '..', '..', 'package.json'));

const TABLES = [
  'settings',
  'finance_categories',
  'payment_methods',
  'tasks',
  'notes',
  'subtasks',
  'transactions',
  'budgets',
  'goals',
  'recurring_rules',
  'activity',
];

const DELETE_ORDER = [
  'activity',
  'recurring_rules',
  'budgets',
  'transactions',
  'goals',
  'subtasks',
  'tasks',
  'notes',
  'payment_methods',
  'finance_categories',
  'settings',
];

const INSERT_ORDER = [
  'settings',
  'finance_categories',
  'payment_methods',
  'tasks',
  'notes',
  'subtasks',
  'transactions',
  'budgets',
  'goals',
  'recurring_rules',
  'activity',
];

function tableColumns(db, table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
}

function dumpTables(db) {
  const tables = {};
  for (const table of TABLES) tables[table] = db.prepare(`SELECT * FROM ${table}`).all();
  return tables;
}

function stringifyBackup(db) {
  return JSON.stringify(
    {
      app: 'CampusDesk',
      version: 1,
      exported_at: nowIso(),
      tables: dumpTables(db),
    },
    null,
    2
  );
}

module.exports = function registerSystemRoutes(router, db) {
  router.get('/api/health', () => ({ ok: true, version: pkg.version, date: localDate() }));

  router.get('/api/meta', () => {
    const settings = getSettings(db);
    const taskMeta = tasksRoutes.taskMeta(db);
    const notesMeta = notesRoutes.notesMeta(db);
    const counts = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM tasks WHERE deleted_at IS NULL) AS tasks,
          (SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL) AS notes,
          (SELECT COUNT(*) FROM transactions) AS transactions,
          (SELECT COUNT(*) FROM goals WHERE archived = 0) AS goals`
      )
      .get();
    return {
      app: { name: 'CampusDesk', version: pkg.version },
      today: localDate(),
      settings,
      tasks: taskMeta,
      notes: notesMeta,
      finance: {
        categories: categoryList(db),
        methods: methodList(db),
        counts: {
          transactions: Number(counts.transactions),
          goals: Number(counts.goals),
        },
      },
      counts: {
        tasks: Number(counts.tasks),
        notes: Number(counts.notes),
        transactions: Number(counts.transactions),
      },
      enums: {
        priorities: PRIORITIES,
        statuses: STATUSES,
        taskRepeats: TASK_REPEATS,
        noteColors: NOTE_COLORS,
        noteSorts: NOTE_SORTS,
        recurringFrequencies: RECURRING_FREQUENCIES,
      },
    };
  });

  router.get('/api/settings', () => getSettings(db));

  router.put('/api/settings', ({ body }) => {
    const patch = settingsPatch(body);
    const upsert = db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [key, value] of Object.entries(patch)) upsert.run(key, String(value));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return getSettings(db);
  });

  router.get('/api/activity', ({ query }) => {
    const limit = intParam(query.get('limit'), 40, { min: 1, max: 200 });
    const rows = db.prepare('SELECT * FROM activity ORDER BY created_at DESC, id DESC LIMIT ?').all(limit);
    return {
      items: rows.map((r) => ({
        id: r.id,
        entity: r.entity,
        entity_id: r.entity_id,
        action: r.action,
        summary: r.summary,
        created_at: r.created_at,
      })),
    };
  });

  router.get('/api/backup', () => ({
    download: {
      filename: `campusdesk-backup-${localDate()}.json`,
      contentType: 'application/json; charset=utf-8',
      body: stringifyBackup(db),
    },
  }));

  router.post('/api/restore', ({ body }) => {
    if (body.confirm !== 'RESTORE') {
      throw new HttpError(400, 'Type RESTORE to confirm replacing all data');
    }
    const backup = body.backup;
    if (!backup || typeof backup !== 'object' || backup.version !== 1 || !backup.tables) {
      throw new HttpError(400, 'This file is not a valid CampusDesk backup (version 1)');
    }
    if (!backup.tables || typeof backup.tables !== 'object') {
      throw new HttpError(400, 'The backup does not contain a tables object');
    }

    const data = {};
    for (const table of TABLES) {
      const raw = backup.tables[table];
      if (raw === undefined) {
        data[table] = [];
        continue;
      }
      if (!Array.isArray(raw)) throw new HttpError(400, `Backup table ${table} is invalid`);
      if (raw.length > 200000) throw new HttpError(400, `Backup table ${table} is too large`);
      data[table] = raw;
    }

    const columnsByTable = {};
    for (const table of TABLES) columnsByTable[table] = tableColumns(db, table);

    // Validate every value before changing anything.
    for (const table of TABLES) {
      const cols = columnsByTable[table];
      data[table].forEach((row, index) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          throw new HttpError(400, `Row ${index + 1} in ${table} is invalid`);
        }
        for (const [key, value] of Object.entries(row)) {
          if (!cols.includes(key)) continue;
          if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
            throw new HttpError(400, `Row ${index + 1} in ${table} has an unsupported value`);
          }
        }
      });
    }

    const safety = backupDatabase('pre-restore');

    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of DELETE_ORDER) db.exec(`DELETE FROM ${table}`);
      for (const table of INSERT_ORDER) {
        const cols = columnsByTable[table];
        for (const row of data[table]) {
          const used = cols.filter((c) => Object.prototype.hasOwnProperty.call(row, c));
          if (!used.length) continue;
          const placeholders = used.map(() => '?').join(', ');
          const stmt = db.prepare(`INSERT INTO ${table} (${used.join(', ')}) VALUES (${placeholders})`);
          stmt.run(
            ...used.map((c) => {
              const value = row[c];
              if (typeof value === 'boolean') return value ? 1 : 0;
              return value;
            })
          );
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }

    seedSettings(db);
    const counts = {};
    for (const table of TABLES) {
      counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    }
    return {
      ok: true,
      restored_at: nowIso(),
      counts,
      safety_backup: safety ? path.basename(safety) : null,
    };
  });

  router.get('/api/backups', () => {
    try {
      const files = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => /^data-[\w.-]+\.db$/.test(f))
        .map((f) => {
          const stat = fs.statSync(path.join(BACKUP_DIR, f));
          return { name: f, size: stat.size, created_at: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { items: files };
    } catch {
      return { items: [] };
    }
  });

  // On-demand snapshot, in addition to the automatic one taken at startup and
  // before destructive operations.
  router.post('/api/backups', () => {
    const file = backupDatabase('manual');
    if (!file) throw new HttpError(500, 'Could not write a backup snapshot');
    return { ok: true, name: path.basename(file) };
  });

  // Download a snapshot by name. The name is matched against the directory
  // listing so a crafted path can never escape _backups/.
  router.get('/api/backups/:name', ({ params }) => {
    const name = String(params.name || '');
    if (!/^data-[\w.-]+\.db$/.test(name) || name.includes('..')) {
      throw new HttpError(400, 'Invalid backup name');
    }
    const file = path.join(BACKUP_DIR, name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      throw new HttpError(404, 'Backup not found');
    }
    return {
      download: {
        filename: name,
        contentType: 'application/vnd.sqlite3',
        body: fs.readFileSync(file),
      },
    };
  });
};
