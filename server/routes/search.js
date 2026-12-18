'use strict';

const { HttpError, likePattern, intParam, parseJson } = require('../util');
const { TASK_SELECT, TX_SELECT, mapTask, mapTransaction } = require('../models');

module.exports = function registerSearchRoutes(router, db) {
  router.get('/api/search', ({ query }) => {
    const q = String(query.get('q') || '').trim();
    if (!q) return { q, tasks: [], notes: [], transactions: [], total: 0 };
    if (q.length > 100) throw new HttpError(400, 'Search text is too long');
    const limit = intParam(query.get('limit'), 6, { min: 1, max: 25 });
    const pattern = likePattern(q);

    const tasks = db
      .prepare(
        `${TASK_SELECT}
         WHERE t.deleted_at IS NULL AND t.archived = 0
           AND (t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\'
                OR t.subject LIKE ? ESCAPE '\\' OR t.tags LIKE ? ESCAPE '\\')
         ORDER BY t.status = 'done', CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date
         LIMIT ?`
      )
      .all(pattern, pattern, pattern, pattern, limit)
      .map(mapTask);

    const notes = db
      .prepare(
        `SELECT id, title, content, folder, color, tags, pinned, updated_at
         FROM notes
         WHERE deleted_at IS NULL AND archived = 0
           AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\'
                OR folder LIKE ? ESCAPE '\\' OR tags LIKE ? ESCAPE '\\')
         ORDER BY pinned DESC, updated_at DESC LIMIT ?`
      )
      .all(pattern, pattern, pattern, pattern, limit)
      .map((n) => ({
        id: n.id,
        title: n.title,
        folder: n.folder,
        color: n.color,
        tags: parseJson(n.tags, []),
        pinned: Boolean(n.pinned),
        updated_at: n.updated_at,
        excerpt: String(n.content || '')
          .replace(/[#>*_`~\[\]]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140),
      }));

    const transactions = db
      .prepare(
        `${TX_SELECT}
         WHERE t.title LIKE ? ESCAPE '\\' OR t.note LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\'
         ORDER BY t.occurred_on DESC, t.id DESC LIMIT ?`
      )
      .all(pattern, pattern, pattern, limit)
      .map(mapTransaction);

    return {
      q,
      tasks,
      notes,
      transactions,
      total: tasks.length + notes.length + transactions.length,
    };
  });
};
