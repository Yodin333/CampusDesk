'use strict';

const { HttpError, nowIso, likePattern, parseId, intParam, parseJson, clampText } = require('../util');
const { noteFields, NOTE_SORTS } = require('../validate');
const { logActivity } = require('../db');

function mapNote(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    folder: row.folder || 'General',
    tags: parseJson(row.tags, []),
    color: row.color || 'default',
    pinned: Boolean(row.pinned),
    favorite: Boolean(row.favorite),
    archived: Boolean(row.archived),
    deleted_at: row.deleted_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function getNote(db, id, { includeDeleted = true } = {}) {
  const row = includeDeleted
    ? db.prepare('SELECT * FROM notes WHERE id = ?').get(id)
    : db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(id);
  return row ? mapNote(row) : null;
}

function notesMeta(db) {
  const rows = db.prepare('SELECT folder, tags, pinned, favorite, archived FROM notes WHERE deleted_at IS NULL').all();
  const folders = new Set();
  const tags = new Set();
  let pinned = 0;
  let favorite = 0;
  let archived = 0;
  for (const row of rows) {
    if (row.folder) folders.add(row.folder);
    for (const tag of parseJson(row.tags, [])) tags.add(tag);
    if (row.pinned) pinned++;
    if (row.favorite) favorite++;
    if (row.archived) archived++;
  }
  const counts = db
    .prepare(
      `SELECT
        SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS active,
        SUM(CASE WHEN deleted_at IS NULL AND archived = 0 THEN 1 ELSE 0 END) AS visible,
        SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS trash
       FROM notes`
    )
    .get();
  return {
    folders: [...folders].sort((a, b) => a.localeCompare(b)),
    tags: [...tags].sort((a, b) => a.localeCompare(b)),
    pinned,
    favorite,
    archived,
    counts: {
      all: Number(counts.active) || 0,
      visible: Number(counts.visible) || 0,
      trash: Number(counts.trash) || 0,
    },
  };
}

module.exports = function registerNoteRoutes(router, db) {
  router.get('/api/notes/meta', () => notesMeta(db));

  router.get('/api/notes', ({ query }) => {
    const view = query.get('view') || 'all';
    const allowed = ['all', 'favorites', 'pinned', 'archive', 'trash'];
    if (!allowed.includes(view)) throw new HttpError(400, 'notes view is invalid');

    const where = [];
    const params = [];
    if (view === 'trash') {
      where.push('deleted_at IS NOT NULL');
    } else {
      where.push('deleted_at IS NULL');
      where.push(view === 'archive' ? 'archived = 1' : 'archived = 0');
      if (view === 'favorites') where.push('favorite = 1');
      if (view === 'pinned') where.push('pinned = 1');
    }

    if (query.get('folder')) {
      where.push('folder = ?');
      params.push(query.get('folder'));
    }
    if (query.get('tag')) {
      where.push("lower(tags) LIKE lower(?) ESCAPE '\\'");
      params.push(likePattern(`"${query.get('tag')}"`));
    }
    const q = (query.get('q') || '').trim();
    if (q) {
      const pattern = likePattern(q);
      where.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\' OR folder LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')");
      params.push(pattern, pattern, pattern, pattern);
    }

    const sortParam = query.get('sort') || 'updated';
    const sort = NOTE_SORTS.includes(sortParam) ? sortParam : 'updated';
    const order = sort === 'title' ? 'title COLLATE NOCASE ASC' : `${sort}_at DESC`;
    const limit = intParam(query.get('limit'), 500, { min: 1, max: 2000 });
    const offset = intParam(query.get('offset'), 0, { min: 0, max: 100000 });

    const rows = db
      .prepare(
        `SELECT * FROM notes WHERE ${where.join(' AND ')}
         ORDER BY archived ASC, pinned DESC, favorite DESC, ${order}
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);
    const total = db.prepare(`SELECT COUNT(*) AS n FROM notes WHERE ${where.join(' AND ')}`).get(...params).n;
    return { items: rows.map(mapNote), total: Number(total) };
  });

  router.get('/api/notes/:id', ({ params }) => {
    const note = getNote(db, parseId(params.id));
    if (!note) throw new HttpError(404, 'Note not found');
    return note;
  });

  router.post('/api/notes', ({ body }) => {
    const input = noteFields(body);
    const clientId = body.client_id ? String(body.client_id) : null;
    if (clientId) {
      const existing = db.prepare('SELECT id FROM notes WHERE client_id = ?').get(clientId);
      if (existing) return { status: 201, data: getNote(db, existing.id) };
    }
    const now = nowIso();
    const info = db
      .prepare(
        `INSERT INTO notes (title, content, folder, tags, color, pinned, favorite, archived, client_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.title,
        input.content,
        input.folder,
        JSON.stringify(input.tags),
        input.color,
        input.pinned ? 1 : 0,
        input.favorite ? 1 : 0,
        input.archived ? 1 : 0,
        clientId,
        now,
        now
      );
    const id = Number(info.lastInsertRowid);
    logActivity(db, 'note', 'created', clampText(input.title || 'Untitled note', 120), id);
    return { status: 201, data: getNote(db, id) };
  });

  const updateNote = ({ params, body }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Note not found');
    if (existing.deleted_at && body.deleted_at !== null) {
      // Editing a note in the trash is allowed; saving a normal update restores nothing.
    }
    const input = noteFields(body, existing);
    db.prepare(
      `UPDATE notes SET title = ?, content = ?, folder = ?, tags = ?, color = ?,
        pinned = ?, favorite = ?, archived = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      input.title,
      input.content,
      input.folder,
      JSON.stringify(input.tags),
      input.color,
      input.pinned ? 1 : 0,
      input.favorite ? 1 : 0,
      input.archived ? 1 : 0,
      nowIso(),
      id
    );
    return getNote(db, id);
  };

  router.put('/api/notes/:id', updateNote);
  router.patch('/api/notes/:id', updateNote);

  router.delete('/api/notes/trash', () => {
    const row = db.prepare('SELECT COUNT(*) AS n FROM notes WHERE deleted_at IS NOT NULL').get();
    db.prepare('DELETE FROM notes WHERE deleted_at IS NOT NULL').run();
    logActivity(db, 'note', 'trash_emptied', `Permanently deleted ${row.n} note(s)`);
    return { deleted: Number(row.n) };
  });

  router.delete('/api/notes/:id', ({ params, query }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Note not found');
    const permanent = query.get('permanent') === '1';
    if (permanent) {
      db.prepare('DELETE FROM notes WHERE id = ?').run(id);
      db.prepare('UPDATE tasks SET note_id = NULL WHERE note_id = ?').run(id);
      logActivity(db, 'note', 'deleted', clampText(existing.title || 'Untitled note', 120), id);
    } else {
      db.prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ?').run(nowIso(), nowIso(), id);
      db.prepare('UPDATE tasks SET note_id = NULL WHERE note_id = ?').run(id);
      logActivity(db, 'note', 'trashed', clampText(existing.title || 'Untitled note', 120), id);
    }
    return { status: 204 };
  });

  router.post('/api/notes/:id/restore', ({ params }) => {
    const id = parseId(params.id);
    const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Note not found');
    db.prepare('UPDATE notes SET deleted_at = NULL, archived = 0, updated_at = ? WHERE id = ?').run(nowIso(), id);
    logActivity(db, 'note', 'restored', clampText(existing.title || 'Untitled note', 120), id);
    return getNote(db, id);
  });

  return { notesMeta, mapNote };
};

module.exports.notesMeta = notesMeta;
