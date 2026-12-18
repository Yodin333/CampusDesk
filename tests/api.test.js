'use strict';

/**
 * API integration tests. They run against a temporary database so your real
 * data is never touched. Run with: npm test
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusdesk-test-'));
process.env.CAMPUSDESK_DB = path.join(tmpDir, 'test.db');

const { createApp } = require('../server/app');
const { localDate } = require('../server/util');

let app;
let base;

function today() {
  return localDate();
}

async function request(method, endpoint, body) {
  const res = await fetch(base + endpoint, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { res, status: res.status, body: json };
}

before(async () => {
  app = createApp();
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('meta exposes settings, categories and empty-state data', async () => {
  const { status, body } = await request('GET', '/api/meta');
  assert.equal(status, 200);
  assert.equal(body.settings.currency_code, 'NPR');
  assert.ok(body.finance.categories.length >= 10);
  assert.ok(body.finance.methods.length >= 3);
  assert.equal(body.counts.tasks, 0);
  assert.ok(body.app.version);
});

test('task lifecycle, validation, completion and recurrence history', async () => {
  const created = await request('POST', '/api/tasks', {
    title: 'Write API tests',
    description: 'Cover the important paths',
    subject: 'Engineering',
    priority: 'high',
    due_date: today(),
    tags: ['college', 'urgent'],
  });
  assert.equal(created.status, 201);
  const task = created.body;
  assert.equal(task.status, 'todo');
  assert.deepEqual(task.tags, ['college', 'urgent']);

  const fetched = await request('GET', `/api/tasks/${task.id}`);
  assert.equal(fetched.body.title, 'Write API tests');
  assert.deepEqual(fetched.body.subtasks, []);

  const sub = await request('POST', `/api/tasks/${task.id}/subtasks`, { title: 'First step' });
  assert.equal(sub.status, 201);
  const subDone = await request('PUT', `/api/subtasks/${sub.body.id}`, { done: true });
  assert.equal(subDone.body.done, true);

  const done = await request('PATCH', `/api/tasks/${task.id}`, { status: 'done' });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, 'done');
  assert.ok(done.body.completed_at);
  assert.equal(done.body.next_task_id, null);

  const recurring = await request('POST', '/api/tasks', {
    title: 'Daily review',
    due_date: today(),
    repeat_rule: 'daily',
  });
  const finished = await request('PATCH', `/api/tasks/${recurring.body.id}`, { status: 'done' });
  assert.ok(finished.body.next_task_id, 'a new occurrence should be created');
  const next = await request('GET', `/api/tasks/${finished.body.next_task_id}`);
  assert.equal(next.body.status, 'todo');
  assert.ok(next.body.due_date > today());

  const badDate = await request('POST', '/api/tasks', { title: 'Bad', due_date: '2026-02-31' });
  assert.equal(badDate.status, 400);
  const noTitle = await request('POST', '/api/tasks', { title: '   ' });
  assert.equal(noTitle.status, 400);

  const list = await request('GET', '/api/tasks?sort=manual');
  assert.ok(list.body.total >= 3);
  const filtered = await request('GET', '/api/tasks?view=completed');
  assert.ok(filtered.body.items.every((t) => t.status === 'done'));

  const meta = await request('GET', '/api/tasks/meta');
  assert.ok(meta.body.lists.includes('Engineering'));
  assert.ok(meta.body.tags.includes('college'));

  const del = await request('DELETE', `/api/tasks/${task.id}`);
  assert.equal(del.status, 204);
  const missing = await request('GET', `/api/tasks/${task.id}`);
  assert.equal(missing.status, 404);
});

test('notes: create, autosave-style update, search, trash, restore, empty', async () => {
  const created = await request('POST', '/api/notes', {
    title: 'Project ideas',
    content: '# Ideas\n\n- [ ] Build a finance dashboard',
    folder: 'Work',
    tags: ['ideas'],
    color: 'green',
  });
  assert.equal(created.status, 201);
  const note = created.body;
  assert.equal(note.folder, 'Work');

  const saved = await request('PUT', `/api/notes/${note.id}`, {
    content: '# Ideas\n\n- [x] Build a finance dashboard\n\nMore text.',
    pinned: true,
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.pinned, true);

  const search = await request('GET', '/api/search?q=finance');
  assert.ok(search.body.notes.some((n) => n.id === note.id));

  const trashed = await request('DELETE', `/api/notes/${note.id}`);
  assert.equal(trashed.status, 204);
  const trash = await request('GET', '/api/notes?view=trash');
  assert.ok(trash.body.items.some((n) => n.id === note.id));
  const restored = await request('POST', `/api/notes/${note.id}/restore`);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.deleted_at, null);

  const second = await request('POST', '/api/notes', { title: 'Scratch', content: 'x' });
  await request('DELETE', `/api/notes/${second.body.id}`);
  const emptied = await request('DELETE', '/api/notes/trash');
  assert.equal(emptied.body.deleted, 1);
  const after = await request('GET', '/api/notes?view=trash');
  assert.equal(after.body.items.length, 0);
});

test('finance: money precision, summary, budgets, goals, recurring, CSV', async () => {
  const meta = await request('GET', '/api/meta');
  const food = meta.body.finance.categories.find((c) => c.name === 'Food' && c.kind === 'expense');
  const salary = meta.body.finance.categories.find((c) => c.name === 'Salary' && c.kind === 'income');
  const cash = meta.body.finance.methods.find((m) => m.name === 'Cash');
  assert.ok(food && salary && cash);

  const expense = await request('POST', '/api/transactions', {
    kind: 'expense',
    amount: '180.55',
    title: 'Momo and tea',
    category_id: food.id,
    payment_method_id: cash.id,
    occurred_on: today(),
    note: 'Lunch',
  });
  assert.equal(expense.status, 201);
  assert.equal(expense.body.amount_minor, 18055);

  const income = await request('POST', '/api/transactions', {
    kind: 'income',
    amount: 50000,
    title: 'Monthly allowance',
    category_id: salary.id,
    occurred_on: today(),
  });
  assert.equal(income.body.amount_minor, 5000000);

  const bad = await request('POST', '/api/transactions', {
    kind: 'expense',
    amount: '12.345',
    title: 'Too precise',
    occurred_on: today(),
  });
  assert.equal(bad.status, 400);

  const month = today().slice(0, 7);
  const summary = await request('GET', `/api/finance/summary?month=${month}`);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.totals.expense, 180.55);
  assert.equal(summary.body.totals.income, 50000);
  assert.equal(summary.body.totals.net, 49819.45);
  assert.ok(summary.body.byCategory.length >= 1);
  assert.equal(summary.body.monthly.length, 6);

  const budget = await request('POST', '/api/budgets', {
    month,
    category_id: food.id,
    limit: '500',
  });
  assert.equal(budget.status, 201);
  const budgets = await request('GET', `/api/budgets?month=${month}`);
  const foodBudget = budgets.body.items.find((b) => b.category_id === food.id);
  assert.equal(foodBudget.spent, 180.55);
  assert.equal(foodBudget.percent, 36);

  const goal = await request('POST', '/api/goals', {
    name: 'New laptop',
    target: '100000',
    due_date: '2027-01-01',
  });
  assert.equal(goal.status, 201);
  const funded = await request('POST', `/api/goals/${goal.body.id}/contribute`, { amount: '25000.50' });
  assert.equal(funded.body.saved, 25000.5);

  const recurring = await request('POST', '/api/recurring', {
    kind: 'expense',
    amount: '200',
    title: 'Netflix',
    category_id: food.id,
    frequency: 'monthly',
    next_run: today(),
  });
  assert.equal(recurring.status, 201);
  const posted = await request('GET', '/api/transactions?limit=50');
  assert.equal(posted.body.totals.count, 3, 'recurring rule should post once');
  assert.ok(posted.body.items.some((t) => t.title === 'Netflix'));
  const again = await request('GET', '/api/transactions?limit=50');
  assert.equal(again.body.totals.count, 3, 'the same occurrence must not post twice');

  const csv = await fetch(`${base}/api/finance/export.csv?month=${month}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  const csvText = await csv.text();
  assert.match(csvText, /Momo and tea/);

  const dashboard = await request('GET', `/api/dashboard?month=${month}`);
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.body.finance.totals.expense, 380.55);
  assert.ok(dashboard.body.tasks.week.length === 7);
  assert.ok(Array.isArray(dashboard.body.notes));
});

test('settings, global search, activity, notifications', async () => {
  const updated = await request('PUT', '/api/settings', {
    profile_name: 'Aayush',
    currency_symbol: 'Rs',
    theme: 'dark',
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.profile_name, 'Aayush');
  assert.equal(updated.body.theme, 'dark');

  const search = await request('GET', '/api/search?q=momo');
  assert.ok(search.body.transactions.length >= 1);
  assert.ok(search.body.total >= 1);

  const activity = await request('GET', '/api/activity');
  assert.ok(activity.body.items.length >= 1);

  const notifications = await request('GET', '/api/notifications');
  assert.equal(notifications.status, 200);
  assert.ok(Array.isArray(notifications.body.items));
});

test('backup export and restore round-trip preserves data', async () => {
  const backupRes = await fetch(`${base}/api/backup`);
  assert.equal(backupRes.status, 200);
  const backup = await backupRes.json();
  assert.equal(backup.version, 1);
  const transactionCount = backup.tables.transactions.length;
  const taskCount = backup.tables.tasks.length;

  // Create data that is not in the backup, then restore the backup.
  const extra = await request('POST', '/api/tasks', { title: 'Temporary task' });
  assert.equal(extra.status, 201);

  const replaced = await request('POST', '/api/restore', { confirm: 'RESTORE', backup });
  assert.equal(replaced.status, 200);
  assert.equal(replaced.body.counts.transactions, transactionCount);
  assert.equal(replaced.body.counts.tasks, taskCount);

  const after = await request('GET', '/api/tasks');
  assert.ok(!after.body.items.some((t) => t.title === 'Temporary task'));

  const refused = await request('POST', '/api/restore', { confirm: 'nope', backup });
  assert.equal(refused.status, 400);
});

test('unknown routes and methods return useful errors', async () => {
  const missing = await request('GET', '/api/nope');
  assert.equal(missing.status, 404);
  const badMethod = await request('PUT', '/api/meta');
  assert.equal(badMethod.status, 405);
  const shell = await fetch(`${base}/some/client/route`);
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /id="app"/);
});
