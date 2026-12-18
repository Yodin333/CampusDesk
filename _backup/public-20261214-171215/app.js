/* ============================================================
   CampusDesk frontend logic
   ------------------------------------------------------------
   Concepts in this file:
   1. Talking to a REST API with fetch + async/await
   2. Building the page with the DOM (safely: no innerHTML with user data)
   3. Application state + "render" functions
   4. Event handling (forms, clicks, filters)
   5. Hash-based routing (#dashboard, #study, #expenses)
   6. UX details: toasts, undo, loading state, edit mode
   ============================================================ */
'use strict';

// ---------- 1. SMALL HELPERS ----------

const $ = (selector, root = document) => root.querySelector(selector);

/**
 * h("li", { class: "item", onclick: fn }, "text", childElement)
 * A tiny helper that creates DOM elements.
 * Text is added with append()/textContent, so anything a user types
 * is shown as plain text and can never run as code (prevents XSS).
 */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style') el.style.cssText = value;
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) el.append(child);
  }
  return el;
}

// Dates: the API sends "YYYY-MM-DD". We always build dates from LOCAL parts
// so the app shows the right day in Nepal (UTC+5:45), not the UTC day.
const pad = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayISO = () => toISO(new Date());
const thisMonth = () => todayISO().slice(0, 7);
const daysUntil = (iso) => Math.round((parseISO(iso) - parseISO(todayISO())) / 86400000);
const fmtDate = (iso, withYear = false) =>
  parseISO(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear && { year: 'numeric' }) });
const monthLabel = (ym) => parseISO(ym + '-01').toLocaleDateString('en-GB', { month: 'short' });
const monthLong = (ym) => parseISO(ym + '-01').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

const money = (n) => 'Rs ' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- 2. API ----------
// One function for every request. It throws an Error with the server's message
// if something goes wrong, so the rest of the code can use try/catch.
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Is it running?');
  }
  if (res.status === 204) return null;            // "No Content" (used by DELETE)
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// ---------- 3. STATE ----------
const state = {
  tasks: [],
  expenses: [],
  summary: null,
  categories: [],
  editingTaskId: null,
  editingExpenseId: null,
  taskFilter: { status: 'all', subject: '' },
  expenseFilter: { month: thisMonth(), category: '' },
};

// ---------- 4. TOAST (feedback messages) ----------
const toastEl = $('#toast');
let toastTimer;

function toast(message, { type = 'info', actionLabel, onAction } = {}) {
  clearTimeout(toastTimer);
  toastEl.className = 'toast' + (type === 'error' ? ' error' : '');
  toastEl.replaceChildren(h('span', {}, message));
  if (actionLabel) {
    toastEl.append(h('button', { type: 'button', onclick: () => { hideToast(); onAction(); } }, actionLabel));
  }
  toastEl.hidden = false;
  toastTimer = setTimeout(hideToast, actionLabel ? 6000 : 3500);
}
function hideToast() { toastEl.hidden = true; }

// Wrap an async action so that errors always become a visible message.
async function run(action) {
  try { return await action(); }
  catch (err) { toast(err.message, { type: 'error' }); }
}

// ---------- 5. LOADING DATA ----------
async function loadTasks() { state.tasks = await api('/tasks'); }

async function loadExpenses() {
  const { month, category } = state.expenseFilter;
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  if (category) params.set('category', category);
  state.expenses = await api('/expenses?' + params);
}

async function loadSummary() { state.summary = await api('/summary?month=' + thisMonth()); }

// Load everything in parallel, then redraw the screen.
async function refresh() {
  await Promise.all([loadTasks(), loadExpenses(), loadSummary()]);
  renderAll();
}

// ---------- 6. RENDER: DASHBOARD ----------
function renderDashboard() {
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  $('#dash-greeting').textContent =
    `${hello}! Today is ${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.`;

  const open = state.tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => t.repeat === 'none' && t.due_date && daysUntil(t.due_date) < 0);
  const { total, byCategory } = state.summary;
  const top = byCategory[0];

  $('#stats').replaceChildren(
    stat('To do', open.length, `${state.tasks.length - open.length} completed`),
    stat('Overdue', overdue.length, overdue.length ? 'Needs attention' : 'All on track', overdue.length > 0),
    stat('Spent this month', money(total), monthLong(thisMonth())),
    stat('Top category', top ? top.category : '-', top ? money(top.total) : 'No spending yet'),
  );

  // Spending by category: horizontal bars
  $('#dash-month').textContent = monthLong(thisMonth());
  const chart = $('#category-chart');
  if (!byCategory.length) {
    chart.replaceChildren(h('p', { class: 'empty' }, 'No expenses this month yet.'));
  } else {
    const max = byCategory[0].total;
    chart.replaceChildren(
      h('div', { class: 'bars' },
        byCategory.map((row) =>
          h('div', { class: `bar-row cat-${row.category.toLowerCase()}` },
            h('div', { class: 'bar-label' },
              h('span', {}, h('i', { class: 'dot' }), row.category),
              h('span', {}, `${money(row.total)} · ${Math.round((row.total / total) * 100)}%`),
            ),
            h('div', { class: 'bar-track' },
              h('div', { class: 'bar-fill', style: `width:${(row.total / max) * 100}%` })),
          ))),
    );
  }

  // Last 6 calendar months (fill in months with no spending as 0)
  const totals = new Map(state.summary.lastSix.map((r) => [r.month, r.total]));
  const months = [];
  const cursor = new Date();
  cursor.setDate(1);
  for (let i = 5; i >= 0; i--) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth() - i, 1);
    months.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
  }
  const maxMonth = Math.max(1, ...months.map((m) => totals.get(m) || 0));
  $('#month-chart').replaceChildren(
    ...months.map((m) => {
      const value = totals.get(m) || 0;
      return h('div', { class: 'month-col' + (m === thisMonth() ? ' current' : '') },
        h('span', { class: 'val' }, value ? money(value) : '-'),
        h('div', { class: 'col', style: `height:${(value / maxMonth) * 100}%` }),
        h('span', { class: 'lbl' }, monthLabel(m)),
      );
    }),
  );

  // Upcoming tasks: next 5 open tasks that have a due date
  const upcoming = open.filter((t) => t.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date)).slice(0, 5);
  $('#upcoming').replaceChildren(
    ...upcoming.map((t) => {
      const due = dueInfo(t);
      return h('li', { class: 'item' },
        h('div', {},
          h('div', { class: 'title' }, t.title),
          h('div', { class: 'meta' }, h('span', {}, t.subject), h('span', { class: due.cls }, due.text))),
        h('span', { class: `chip ${t.priority}` }, t.priority),
      );
    }),
  );
  $('#upcoming-empty').hidden = upcoming.length > 0;
}

function stat(label, value, hint, alert = false) {
  return h('div', { class: 'card stat' + (alert ? ' alert' : '') },
    h('span', { class: 'label' }, label),
    h('span', { class: 'value' }, String(value)),
    h('span', { class: 'hint' }, hint),
  );
}

// ---------- 7. RENDER: STUDY BOARD ----------
function dueInfo(task) {
  // Daily tasks have no deadline: they come back every morning instead.
  if (task.repeat === 'daily') return { text: task.done ? 'Done today · back tomorrow' : 'Repeats daily', cls: 'due' };
  if (!task.due_date) return { text: 'No due date', cls: 'due' };
  if (task.done) return { text: 'Due ' + fmtDate(task.due_date), cls: 'due' };
  const n = daysUntil(task.due_date);
  if (n < 0) return { text: `Overdue by ${plural(-n, 'day')}`, cls: 'due overdue' };
  if (n === 0) return { text: 'Due today', cls: 'due soon' };
  if (n === 1) return { text: 'Due tomorrow', cls: 'due soon' };
  if (n <= 7) return { text: `Due in ${n} days`, cls: 'due' };
  return { text: 'Due ' + fmtDate(task.due_date), cls: 'due' };
}

function renderTasks() {
  // Keep the subject dropdowns in sync with the subjects that exist
  const subjects = [...new Set(state.tasks.map((t) => t.subject))].sort();
  $('#subject-options').replaceChildren(...subjects.map((s) => h('option', { value: s })));
  const subjectSelect = $('#task-filter-subject');
  if (state.taskFilter.subject && !subjects.includes(state.taskFilter.subject)) state.taskFilter.subject = '';
  subjectSelect.replaceChildren(
    h('option', { value: '' }, 'All subjects'),
    ...subjects.map((s) => h('option', { value: s, selected: s === state.taskFilter.subject }, s)),
  );

  const { status, subject } = state.taskFilter;
  const visible = state.tasks.filter((t) =>
    (status === 'all' || (status === 'open' ? !t.done : t.done)) && (!subject || t.subject === subject));

  const list = $('#task-list');
  list.replaceChildren(...visible.map(taskItem));
  $('#task-count').textContent = plural(visible.length, 'task');

  const empty = $('#task-empty');
  empty.hidden = visible.length > 0;
  empty.textContent = state.tasks.length
    ? 'No tasks match these filters.'
    : 'No tasks yet. Add your first one using the form.';
}

function taskItem(task) {
  const due = dueInfo(task);
  return h('li', { class: 'item' + (task.done ? ' done' : '') + (state.editingTaskId === task.id ? ' editing' : '') },
    h('label', { class: 'check' },
      h('input', {
        type: 'checkbox', checked: !!task.done,
        'aria-label': `Mark "${task.title}" as ${task.done ? 'not done' : 'done'}`,
        onchange: (e) => run(async () => {
          await api(`/tasks/${task.id}`, { method: 'PUT', body: { done: e.target.checked } });
          await refresh();
        }),
      }),
      h('span'),
    ),
    h('div', {},
      h('div', { class: 'title' }, task.title),
      h('div', { class: 'meta' },
        h('span', { class: `chip ${task.priority}` }, task.priority),
        h('span', {}, task.subject),
        h('span', { class: due.cls }, due.text)),
    ),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn small', type: 'button', 'aria-label': `Edit ${task.title}`, onclick: () => startEditTask(task) }, 'Edit'),
      h('button', { class: 'btn small danger', type: 'button', 'aria-label': `Delete ${task.title}`, onclick: () => deleteTask(task) }, 'Delete'),
    ),
  );
}

// ---------- 8. RENDER: EXPENSES ----------
function renderExpenses() {
  const list = $('#expense-list');
  list.replaceChildren(...state.expenses.map(expenseItem));

  const total = state.expenses.reduce((sum, e) => sum + e.amount, 0);
  $('#expense-total').textContent = `${plural(state.expenses.length, 'expense')} · ${money(total)}`;

  const empty = $('#expense-empty');
  empty.hidden = state.expenses.length > 0;
  empty.textContent = 'No expenses found for this filter. Add one using the form.';
}

function expenseItem(exp) {
  return h('li', { class: `item expense cat-${exp.category.toLowerCase()}` + (state.editingExpenseId === exp.id ? ' editing' : '') },
    h('i', { class: 'dot', title: exp.category }),
    h('div', {},
      h('div', { class: 'title' }, exp.title),
      h('div', { class: 'meta' },
        h('span', {}, exp.category),
        h('span', {}, fmtDate(exp.spent_on, true)),
        exp.note ? h('span', {}, exp.note) : null),
    ),
    h('div', { class: 'amount' }, money(exp.amount)),
    h('div', { class: 'buttons' },
      h('button', { class: 'btn small', type: 'button', 'aria-label': `Edit ${exp.title}`, onclick: () => startEditExpense(exp) }, 'Edit'),
      h('button', { class: 'btn small danger', type: 'button', 'aria-label': `Delete ${exp.title}`, onclick: () => deleteExpense(exp) }, 'Delete'),
    ),
  );
}

function renderAll() {
  renderDashboard();
  renderTasks();
  renderExpenses();
}

// ---------- 9. TASK ACTIONS (create / edit / delete) ----------
const taskForm = $('#task-form');

taskForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(taskForm));
  const button = $('#task-submit');
  button.disabled = true;                       // stop double-clicks
  run(async () => {
    if (state.editingTaskId) {
      await api(`/tasks/${state.editingTaskId}`, { method: 'PUT', body: payload });
      toast('Task updated');
    } else {
      await api('/tasks', { method: 'POST', body: payload });
      toast('Task added');
    }
    resetTaskForm();
    await refresh();
  }).finally(() => { button.disabled = false; });
});

function startEditTask(task) {
  state.editingTaskId = task.id;
  taskForm.elements.title.value = task.title;
  taskForm.subject.value = task.subject;
  taskForm.priority.value = task.priority;
  taskForm.due_date.value = task.due_date || '';
  taskForm.repeat.value = task.repeat;
  $('#task-form-title').textContent = 'Edit task';
  $('#task-submit').textContent = 'Save changes';
  $('#task-cancel').hidden = false;
  renderTasks();
  taskForm.elements.title.focus();
  taskForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetTaskForm() {
  state.editingTaskId = null;
  taskForm.reset();
  $('#task-form-title').textContent = 'Add a task';
  $('#task-submit').textContent = 'Add task';
  $('#task-cancel').hidden = true;
}

$('#task-cancel').addEventListener('click', () => { resetTaskForm(); renderTasks(); });

function deleteTask(task) {
  run(async () => {
    await api(`/tasks/${task.id}`, { method: 'DELETE' });
    if (state.editingTaskId === task.id) resetTaskForm();
    await refresh();
    // Undo = create the same task again
    toast('Task deleted', {
      actionLabel: 'Undo',
      onAction: () => run(async () => {
        const { title, subject, priority, due_date, done, repeat } = task;
        await api('/tasks', { method: 'POST', body: { title, subject, priority, due_date, done, repeat } });
        await refresh();
      }),
    });
  });
}

$('#task-filter-status').addEventListener('change', (e) => { state.taskFilter.status = e.target.value; renderTasks(); });
$('#task-filter-subject').addEventListener('change', (e) => { state.taskFilter.subject = e.target.value; renderTasks(); });

// ---------- 10. EXPENSE ACTIONS ----------
const expenseForm = $('#expense-form');

expenseForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const payload = Object.fromEntries(new FormData(expenseForm));
  const button = $('#expense-submit');
  button.disabled = true;
  run(async () => {
    if (state.editingExpenseId) {
      await api(`/expenses/${state.editingExpenseId}`, { method: 'PUT', body: payload });
      toast('Expense updated');
    } else {
      await api('/expenses', { method: 'POST', body: payload });
      toast('Expense added');
    }
    resetExpenseForm();
    await refresh();
  }).finally(() => { button.disabled = false; });
});

function startEditExpense(exp) {
  state.editingExpenseId = exp.id;
  expenseForm.elements.title.value = exp.title;
  expenseForm.amount.value = exp.amount;
  expenseForm.category.value = exp.category;
  expenseForm.spent_on.value = exp.spent_on;
  expenseForm.note.value = exp.note;
  $('#expense-form-title').textContent = 'Edit expense';
  $('#expense-submit').textContent = 'Save changes';
  $('#expense-cancel').hidden = false;
  renderExpenses();
  expenseForm.elements.title.focus();
  expenseForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function resetExpenseForm() {
  state.editingExpenseId = null;
  expenseForm.reset();
  expenseForm.spent_on.value = todayISO();      // default date = today
  $('#expense-form-title').textContent = 'Add an expense';
  $('#expense-submit').textContent = 'Add expense';
  $('#expense-cancel').hidden = true;
}

$('#expense-cancel').addEventListener('click', () => { resetExpenseForm(); renderExpenses(); });

function deleteExpense(exp) {
  run(async () => {
    await api(`/expenses/${exp.id}`, { method: 'DELETE' });
    if (state.editingExpenseId === exp.id) resetExpenseForm();
    await refresh();
    toast('Expense deleted', {
      actionLabel: 'Undo',
      onAction: () => run(async () => {
        const { title, amount, category, spent_on, note } = exp;
        await api('/expenses', { method: 'POST', body: { title, amount, category, spent_on, note } });
        await refresh();
      }),
    });
  });
}

// Expense filters ask the SERVER to filter (see ?month=...&category=... in loadExpenses)
$('#exp-filter-month').addEventListener('change', (e) => {
  state.expenseFilter.month = e.target.value;
  run(async () => { await loadExpenses(); renderExpenses(); });
});
$('#exp-filter-category').addEventListener('change', (e) => {
  state.expenseFilter.category = e.target.value;
  run(async () => { await loadExpenses(); renderExpenses(); });
});

// ---------- 11. ROUTING (#dashboard / #study / #expenses) ----------
const VIEWS = ['dashboard', 'study', 'expenses'];

function route({ moveFocus = false } = {}) {
  const wanted = location.hash.slice(1);
  const name = VIEWS.includes(wanted) ? wanted : 'dashboard';
  for (const view of VIEWS) $(`#view-${view}`).hidden = view !== name;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = `${{ dashboard: 'Dashboard', study: 'StudyBoard', expenses: 'Expenses' }[name]} · CampusDesk`;
  if (moveFocus) $(`#view-${name} h1`).focus();   // helps screen-reader users
}
window.addEventListener('hashchange', () => route({ moveFocus: true }));

// ---------- 12. THEME TOGGLE ----------
$('#theme-toggle').addEventListener('click', () => {
  const root = document.documentElement;
  const systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const current = root.dataset.theme || (systemDark ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  root.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* storage unavailable: ignore */ }
});

// Escape cancels editing
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state.editingTaskId) { resetTaskForm(); renderTasks(); }
  if (state.editingExpenseId) { resetExpenseForm(); renderExpenses(); }
});

// When you come back to the tab (or unlock your phone) on a new day, reload the
// data so yesterday's daily tasks show up unticked.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) run(refresh);
});

// ---------- 13. START ----------
async function init() {
  route();
  $('#exp-filter-month').value = state.expenseFilter.month;
  resetExpenseForm();
  await run(async () => {
    const meta = await api('/meta');
    state.categories = meta.categories;
    $('#exp-category').replaceChildren(...meta.categories.map((c) => h('option', { value: c }, c)));
    $('#exp-category').value = 'Food';
    $('#exp-filter-category').replaceChildren(
      h('option', { value: '' }, 'All categories'),
      ...meta.categories.map((c) => h('option', { value: c }, c)),
    );
    await refresh();
  });
}
init();
