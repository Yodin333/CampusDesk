'use strict';

const {
  localDate,
  currentMonth,
  monthBounds,
  monthRange,
  addDays,
  minorToNumber,
} = require('../util');
const { month: checkMonth } = require('../validate');
const { TASK_SELECT, TX_SELECT, mapTask, mapTransaction } = require('../models');
const financeRoutes = require('./finance');

const { processRecurring, budgetStatus, goalList } = financeRoutes;

function sumTotals(db, from, to) {
  const row = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income,
        COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expense,
        COUNT(*) AS count
       FROM transactions WHERE occurred_on BETWEEN ? AND ?`
    )
    .get(from, to);
  return {
    income: minorToNumber(row.income),
    expense: minorToNumber(row.expense),
    net: minorToNumber(Number(row.income) - Number(row.expense)),
    count: Number(row.count),
  };
}

module.exports = function registerDashboardRoutes(router, db) {
  router.get('/api/dashboard', ({ query }) => {
    processRecurring(db);
    const month = checkMonth(query.get('month') || currentMonth(), 'month');
    const today = localDate();
    const bounds = monthBounds(month);

    const todayTasks = db
      .prepare(
        `${TASK_SELECT}
         WHERE t.deleted_at IS NULL AND t.archived = 0 AND t.status != 'done'
           AND (t.due_date = ? OR (t.due_date IS NULL AND t.repeat_rule != 'none'))
         ORDER BY CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.sort_order, t.id`
      )
      .all(today)
      .map(mapTask);

    const overdueRows = db
      .prepare(
        `${TASK_SELECT}
         WHERE t.deleted_at IS NULL AND t.archived = 0 AND t.status != 'done' AND t.due_date < ?
         ORDER BY t.due_date ASC, t.id`
      )
      .all(today);
    const overdue = overdueRows.slice(0, 8).map(mapTask);

    const upcoming = db
      .prepare(
        `${TASK_SELECT}
         WHERE t.deleted_at IS NULL AND t.archived = 0 AND t.status != 'done'
           AND t.due_date > ? AND t.due_date <= ?
         ORDER BY t.due_date ASC, t.id LIMIT 8`
      )
      .all(today, addDays(today, 14))
      .map(mapTask);

    const completedToday = db
      .prepare("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND status = 'done' AND done_on = ?")
      .get(today).n;

    const counts = db
      .prepare(
        `SELECT
          SUM(CASE WHEN status != 'done' THEN 1 ELSE 0 END) AS open,
          SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
          SUM(CASE WHEN status != 'done' AND due_date < ? THEN 1 ELSE 0 END) AS overdue
         FROM tasks WHERE deleted_at IS NULL AND archived = 0`
      )
      .get(today);

    const week = [];
    const doneByDay = db
      .prepare(
        `SELECT done_on AS date, COUNT(*) AS n FROM tasks
         WHERE deleted_at IS NULL AND status = 'done' AND done_on >= ? AND done_on <= ?
         GROUP BY done_on`
      )
      .all(addDays(today, -6), today);
    const doneMap = new Map(doneByDay.map((r) => [r.date, Number(r.n)]));
    for (let i = 6; i >= 0; i--) {
      const date = addDays(today, -i);
      week.push({ date, done: doneMap.get(date) || 0 });
    }

    const totals = sumTotals(db, bounds.from, bounds.to);
    const prevBounds = monthBounds(monthRange(month, 2)[0]);
    const previous = sumTotals(db, prevBounds.from, prevBounds.to);

    const byCategory = db
      .prepare(
        `SELECT c.id, c.name, c.color, COALESCE(SUM(t.amount_minor), 0) AS total, COUNT(*) AS count
         FROM transactions t LEFT JOIN finance_categories c ON c.id = t.category_id
         WHERE t.kind = 'expense' AND t.occurred_on BETWEEN ? AND ?
         GROUP BY c.id ORDER BY total DESC`
      )
      .all(bounds.from, bounds.to)
      .map((r) => ({
        id: r.id,
        name: r.name || 'Uncategorised',
        color: r.color || '#7a8494',
        total_minor: Number(r.total),
        total: minorToNumber(r.total),
        count: Number(r.count),
      }));

    const months = monthRange(month, 6);
    const monthRows = db
      .prepare(
        `SELECT substr(occurred_on, 1, 7) AS month,
          COALESCE(SUM(CASE WHEN kind = 'income' THEN amount_minor ELSE 0 END), 0) AS income,
          COALESCE(SUM(CASE WHEN kind = 'expense' THEN amount_minor ELSE 0 END), 0) AS expense
         FROM transactions WHERE occurred_on BETWEEN ? AND ? GROUP BY month`
      )
      .all(`${months[0]}-01`, bounds.to);
    const monthMap = new Map(monthRows.map((r) => [r.month, r]));
    const monthly = months.map((m) => ({
      month: m,
      income: minorToNumber(monthMap.get(m)?.income || 0),
      expense: minorToNumber(monthMap.get(m)?.expense || 0),
    }));

    const recentTransactions = db
      .prepare(`${TX_SELECT} WHERE t.occurred_on BETWEEN ? AND ? ORDER BY t.occurred_on DESC, t.id DESC LIMIT 6`)
      .all(bounds.from, bounds.to)
      .map(mapTransaction);

    const notes = db
      .prepare(
        `SELECT id, title, folder, color, tags, pinned, favorite, updated_at, created_at, content
         FROM notes WHERE deleted_at IS NULL AND archived = 0
         ORDER BY pinned DESC, updated_at DESC LIMIT 4`
      )
      .all()
      .map((n) => ({
        id: n.id,
        title: n.title,
        folder: n.folder,
        color: n.color,
        tags: JSON.parse(n.tags || '[]'),
        pinned: Boolean(n.pinned),
        favorite: Boolean(n.favorite),
        updated_at: n.updated_at,
        excerpt: String(n.content || '')
          .replace(/[#>*_`~\[\]]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 140),
      }));

    const budgets = budgetStatus(db, month);
    const goals = goalList(db).slice(0, 4);

    const reminders = db
      .prepare(
        `${TASK_SELECT}
         WHERE t.deleted_at IS NULL AND t.archived = 0 AND t.status != 'done'
           AND t.reminder_at IS NOT NULL AND t.reminder_at <= ?
         ORDER BY t.reminder_at ASC LIMIT 6`
      )
      .all(`${today}T23:59`)
      .map(mapTask);

    return {
      month,
      today,
      tasks: {
        today: todayTasks,
        overdue,
        upcoming,
        reminders,
        counts: {
          open: Number(counts.open) || 0,
          done: Number(counts.done) || 0,
          overdue: Number(counts.overdue) || 0,
          completedToday: Number(completedToday) || 0,
        },
        week,
      },
      finance: {
        month,
        totals,
        previous,
        byCategory,
        monthly,
        budgets,
        recent: recentTransactions,
        goals,
        savingsRate: totals.income > 0 ? Math.round((totals.net / totals.income) * 100) : null,
      },
      notes,
    };
  });

  router.get('/api/notifications', () => {
    processRecurring(db);
    const today = localDate();
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const nowLocal = `${localDate(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const month = currentMonth();
    const items = [];

    const overdue = db
      .prepare(
        `SELECT id, title, due_date, priority FROM tasks
         WHERE deleted_at IS NULL AND archived = 0 AND status != 'done'
           AND due_date < ? ORDER BY due_date ASC LIMIT 6`
      )
      .all(today);
    for (const task of overdue) {
      items.push({
        id: `task-overdue-${task.id}`,
        type: 'task',
        tone: 'danger',
        title: task.title,
        detail: `Overdue since ${task.due_date}`,
        entity_id: task.id,
        href: '#/tasks?view=overdue',
      });
    }

    const dueToday = db
      .prepare(
        `SELECT id, title, priority FROM tasks
         WHERE deleted_at IS NULL AND archived = 0 AND status != 'done' AND due_date = ?
         ORDER BY CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id LIMIT 6`
      )
      .all(today);
    for (const task of dueToday) {
      items.push({
        id: `task-today-${task.id}`,
        type: 'task',
        tone: task.priority === 'high' ? 'warning' : 'info',
        title: task.title,
        detail: 'Due today',
        entity_id: task.id,
        href: '#/tasks?view=today',
      });
    }

    const reminders = db
      .prepare(
        `SELECT id, title, reminder_at FROM tasks
         WHERE deleted_at IS NULL AND archived = 0 AND status != 'done'
           AND reminder_at IS NOT NULL AND reminder_at <= ? AND reminder_at >= ?
         ORDER BY reminder_at ASC LIMIT 6`
      )
      .all(nowLocal, `${addDays(today, -1)}T00:00`);
    for (const task of reminders) {
      items.push({
        id: `task-reminder-${task.id}`,
        type: 'reminder',
        tone: 'accent',
        title: task.title,
        detail: `Reminder ${task.reminder_at.slice(11, 16).replace('T', ' ')}`,
        entity_id: task.id,
        href: '#/tasks?view=today',
      });
    }

    const budgets = budgetStatus(db, month);
    for (const budget of budgets) {
      if (budget.percent >= 80) {
        items.push({
          id: `budget-${budget.id}`,
          type: 'finance',
          tone: budget.percent >= 100 ? 'danger' : 'warning',
          title: budget.category_name,
          detail:
            budget.percent >= 100
              ? `Over budget by ${Math.abs(budget.remaining).toLocaleString('en-IN')}`
              : `${budget.percent}% of the monthly budget used`,
          href: '#/finance?tab=budgets',
        });
      }
    }

    const goals = goalList(db);
    for (const goal of goals) {
      if (goal.percent >= 100) continue;
      if (goal.due_date && goal.due_date <= addDays(today, 14)) {
        items.push({
          id: `goal-${goal.id}`,
          type: 'goal',
          tone: goal.due_date < today ? 'danger' : 'info',
          title: goal.name,
          detail: goal.due_date < today ? 'Goal due date has passed' : `Goal due ${goal.due_date}`,
          href: '#/finance?tab=goals',
        });
      }
    }

    return { items, generated_at: new Date().toISOString(), count: items.length };
  });
};
