import { h, fill, debounce, isTypingTarget } from './lib/dom.js';
import { hydrateIcons, icon } from './lib/icons.js';
import { api } from './lib/api.js';
import { store } from './lib/store.js';
import { toastError } from './lib/toast.js';
import { openMenu, closeMenu, isMenuOpen } from './lib/menu.js';
import { openModal } from './lib/modal.js';
import { errorState } from './lib/ui.js';
import { isoToday } from './lib/format.js';
import { openTaskDialog } from './dialogs/task-dialog.js';
import { openTransactionDialog } from './dialogs/transaction-dialog.js';

import * as dashboardView from './views/dashboard.js';
import * as tasksView from './views/tasks.js';
import * as financeView from './views/finance.js';
import * as notesView from './views/notes.js';
import * as settingsView from './views/settings.js';
import * as searchView from './views/search.js';

const ROUTES = {
  dashboard: { module: dashboardView, eyebrow: 'Workspace', title: 'Overview' },
  tasks: { module: tasksView, eyebrow: 'Workspace', title: 'Tasks' },
  finance: { module: financeView, eyebrow: 'Workspace', title: 'Money' },
  notes: { module: notesView, eyebrow: 'Workspace', title: 'Notes' },
  settings: { module: settingsView, eyebrow: 'Workspace', title: 'Settings' },
  search: { module: searchView, eyebrow: 'Workspace', title: 'Search' },
};

const viewRoot = document.getElementById('view-root');
const shell = document.getElementById('app');
const pageTitle = document.getElementById('page-title');
const pageEyebrow = document.getElementById('page-eyebrow');
const sidebar = document.getElementById('sidebar');
const backdrop = document.getElementById('sidebar-backdrop');

let cleanup = null;
let navToken = 0;
let currentSection = 'dashboard';

/* ------------------------------------------------------------------ *
 * Page headings
 * ------------------------------------------------------------------ */

function setHeading(title, eyebrow = null, { documentTitle = true } = {}) {
  if (pageTitle) pageTitle.textContent = title;
  if (pageEyebrow && eyebrow) pageEyebrow.textContent = eyebrow;
  if (documentTitle) document.title = title ? `${title} · CampusDesk` : 'CampusDesk';
}

/* ------------------------------------------------------------------ *
 * Navigation state
 * ------------------------------------------------------------------ */

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const route = parts[0] || 'dashboard';
  return {
    route: ROUTES[route] ? route : 'dashboard',
    parts,
    query: new URLSearchParams(queryPart || ''),
  };
}

function hrefFor(section, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    query.set(key, String(value));
  }
  const qs = query.toString();
  return `#/${section}${qs ? `?${qs}` : ''}`;
}

function paintNav(section) {
  currentSection = section;
  for (const el of document.querySelectorAll('[data-nav]')) {
    if (el.getAttribute('data-nav') === section) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
}

function closeSidebar() {
  if (!shell) return;
  shell.classList.remove('nav-open');
  if (backdrop) backdrop.hidden = true;
  const openBtn = document.getElementById('sidebar-open');
  if (openBtn) openBtn.setAttribute('aria-expanded', 'false');
  const closeBtn = document.getElementById('sidebar-close');
  if (closeBtn) closeBtn.focus({ preventScroll: true });
}

function openSidebar() {
  if (!shell) return;
  shell.classList.add('nav-open');
  if (backdrop) backdrop.hidden = false;
  const openBtn = document.getElementById('sidebar-open');
  if (openBtn) openBtn.setAttribute('aria-expanded', 'true');
  const first = sidebar && sidebar.querySelector('a, button');
  if (first) first.focus({ preventScroll: true });
}

/* ------------------------------------------------------------------ *
 * Context shared with views
 * ------------------------------------------------------------------ */

function navigate(hash) {
  closeMenu();
  if (location.hash === hash) {
    renderRoute();
    return;
  }
  location.hash = hash;
}

function openTask(options = {}) {
  return openTaskDialog(options);
}

function openTransaction(options = {}) {
  return openTransactionDialog(options);
}

function openNote(noteId) {
  navigate(hrefFor('notes', { note: noteId }));
}

const ctx = {
  api,
  store,
  h,
  navigate,
  hrefFor,
  openTask,
  openTransaction,
  openNote,
  setTitle: (title, eyebrow) => setHeading(title, eyebrow),
  refresh: () => store.refresh(),
  openSearch,
  openQuickAdd,
  showShortcuts,
};

/* ------------------------------------------------------------------ *
 * Router
 * ------------------------------------------------------------------ */

async function renderRoute() {
  const parsed = parseHash();
  const route = ROUTES[parsed.route];
  const token = ++navToken;

  paintNav(parsed.route);
  setHeading(route.title, route.eyebrow);

  if (shell && shell.classList.contains('nav-open')) closeSidebar();
  if (cleanup) {
    try {
      cleanup();
    } catch (err) {
      console.error('View cleanup failed', err);
    }
    cleanup = null;
  }

  if (!viewRoot) return;
  viewRoot.setAttribute('aria-busy', 'true');

  const viewCtx = {
    ...ctx,
    query: parsed.query,
    parts: parsed.parts,
    route: parsed.route,
  };

  try {
    const result = await route.module.render(viewRoot, viewCtx);
    if (token !== navToken) return;
    cleanup = typeof result === 'function' ? result : null;
  } catch (err) {
    if (token !== navToken) return;
    console.error('Could not render route', err);
    fill(
      viewRoot,
      errorState({
        title: 'This page could not be shown',
        text: err && err.message ? err.message : 'Please try again.',
        onRetry: renderRoute,
      })
    );
  } finally {
    if (token === navToken) viewRoot.removeAttribute('aria-busy');
  }
}

/** Change the URL without triggering a hash navigation (used for filters). */
function replaceHash(hash, { render = false } = {}) {
  try {
    history.replaceState(null, '', hash);
  } catch {
    location.hash = hash;
    return;
  }
  if (render) renderRoute();
}

/* ------------------------------------------------------------------ *
 * Counts, theme, profile
 * ------------------------------------------------------------------ */

function paintCounts() {
  const taskCount = store.tasksMeta.counts ? Number(store.tasksMeta.counts.open) || 0 : 0;
  const noteCount = store.notesMeta.counts ? Number(store.notesMeta.counts.visible) || 0 : 0;
  for (const el of document.querySelectorAll('[data-count="tasks"]')) {
    el.textContent = String(taskCount);
    el.hidden = taskCount === 0;
  }
  for (const el of document.querySelectorAll('[data-count="notes"]')) {
    el.textContent = String(noteCount);
    el.hidden = noteCount === 0;
  }
}

function paintProfile() {
  const name = document.getElementById('profile-name');
  const avatar = document.getElementById('profile-avatar');
  const display = String((store.settings && store.settings.profile_name) || '').trim();
  if (name) name.textContent = display || 'Personal space';
  if (avatar) {
    if (!display) avatar.textContent = 'C';
    else {
      const parts = display.split(/\s+/).filter(Boolean);
      avatar.textContent =
        parts.length === 1
          ? parts[0].slice(0, 2).toUpperCase()
          : (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
  }
}

/* ------------------------------------------------------------------ *
 * Quick add
 * ------------------------------------------------------------------ */

function quickAddItems() {
  return [
    { label: 'Create', heading: true },
    {
      icon: 'check-circle',
      label: 'New task',
      kbd: 'N',
      onClick: () => openTask({ defaults: { due_date: isoToday() }, onSaved: () => store.refresh() }),
    },
    {
      icon: 'wallet',
      label: 'Add expense',
      kbd: 'E',
      onClick: () =>
        openTransaction({
          defaults: { kind: 'expense', occurred_on: isoToday() },
          onSaved: () => store.refresh(),
        }),
    },
    {
      icon: 'trending-up',
      label: 'Add income',
      onClick: () =>
        openTransaction({
          defaults: { kind: 'income', occurred_on: isoToday() },
          onSaved: () => store.refresh(),
        }),
    },
    {
      icon: 'file-text',
      label: 'New note',
      kbd: 'Shift N',
      onClick: () => createBlankNote(),
    },
    { separator: true },
    {
      icon: 'target',
      label: 'Set a savings goal',
      onClick: () => navigate(hrefFor('finance', { tab: 'goals' })),
    },
    {
      icon: 'calendar',
      label: 'Open today',
      onClick: () => navigate(hrefFor('tasks', { view: 'today' })),
    },
  ];
}

async function createBlankNote() {
  try {
    const note = await api.createNote({
      title: '',
      content: '',
      folder: 'General',
    });
    await store.refresh();
    navigate(hrefFor('notes', { note: note.id }));
  } catch (err) {
    toastError(err);
  }
}

function openQuickAdd(anchor) {
  let target = anchor;
  if (!target) {
    target = [document.getElementById('quick-add-top'), document.getElementById('quick-add'), document.getElementById('quick-add-mobile')].find(
      (el) => el && el.offsetParent !== null
    );
  }
  if (!target) {
    openTask({ defaults: { due_date: isoToday() } });
    return;
  }
  for (const button of document.querySelectorAll('[aria-haspopup="menu"]')) {
    if (button !== target) button.setAttribute('aria-expanded', 'false');
  }
  target.setAttribute('aria-expanded', 'true');
  const menu = openMenu(target, quickAddItems(), { align: 'start', width: 240, label: 'Create new' });
  if (menu && menu.el) {
    const observer = new MutationObserver(() => {
      if (!document.body.contains(menu.el)) {
        target.setAttribute('aria-expanded', 'false');
        observer.disconnect();
      }
    });
    observer.observe(document.getElementById('overlay-root') || document.body, { childList: true });
  }
}

/* ------------------------------------------------------------------ *
 * Search palette
 * ------------------------------------------------------------------ */

let searchModal = null;

const JUMP_COMMANDS = [
  { icon: 'grid', label: 'Go to overview', hint: 'G D', run: () => navigate('#/dashboard') },
  { icon: 'check-circle', label: 'Go to tasks', hint: 'G T', run: () => navigate('#/tasks') },
  { icon: 'wallet', label: 'Go to finance', hint: 'G F', run: () => navigate('#/finance') },
  { icon: 'file-text', label: 'Go to notes', hint: 'G N', run: () => navigate('#/notes') },
  { icon: 'settings', label: 'Go to settings', run: () => navigate('#/settings') },
];

const CREATE_COMMANDS = [
  { icon: 'plus', label: 'New task', hint: 'N', run: () => openTask({ defaults: { due_date: isoToday() } }) },
  {
    icon: 'wallet',
    label: 'Add expense',
    hint: 'E',
    run: () => openTransaction({ defaults: { kind: 'expense', occurred_on: isoToday() } }),
  },
  {
    icon: 'trending-up',
    label: 'Add income',
    run: () => openTransaction({ defaults: { kind: 'income', occurred_on: isoToday() } }),
  },
  { icon: 'file-text', label: 'New note', hint: 'Shift N', run: createBlankNote },
];

function paletteItem(item) {
  const button = h(
    'button',
    {
      class: 'palette__item',
      type: 'button',
      'data-palette-item': '',
      onclick: () => {
        closeSearch();
        // Let the dialog close before opening another one.
        setTimeout(() => item.run(), 30);
      },
    },
    h('span', { class: 'palette__icon' }, icon(item.icon || 'arrow-right', 'icon')),
    h(
      'span',
      { class: 'palette__main' },
      h('span', { class: 'palette__title' }, item.label),
      item.sub ? h('span', { class: 'palette__sub' }, item.sub) : null
    ),
    item.hint ? h('span', { class: 'palette__hint' }, item.hint) : null
  );
  button.__action = item.run;
  return button;
}

function closeSearch() {
  if (searchModal) {
    const modal = searchModal;
    searchModal = null;
    modal.close();
  }
}

function openSearch(initialQuery = '') {
  if (searchModal) {
    const input = searchModal.dialog.querySelector('.palette__input');
    if (input) {
      input.focus();
      input.select();
    }
    return;
  }

  let query = initialQuery;
  let items = [];
  let activeIndex = 0;
  let controller = null;
  let disposed = false;

  const input = h('input', {
    class: 'palette__input',
    type: 'search',
    placeholder: 'Search tasks, notes and transactions…',
    'aria-label': 'Search everything',
    autocomplete: 'off',
    spellcheck: 'false',
    value: query,
  });
  const body = h('div', { class: 'palette__body', id: 'palette-results' });
  const palette = h(
    'div',
    { class: 'palette' },
    h(
      'div',
      { class: 'palette__input-row' },
      icon('search', 'icon'),
      input,
      h('kbd', null, 'Esc')
    ),
    body,
    h(
      'div',
      { class: 'palette__foot' },
      h('span', null, h('kbd', null, '↑'), h('kbd', null, '↓'), 'navigate'),
      h('span', null, h('kbd', null, '↵'), 'open'),
      h('span', { style: { marginLeft: 'auto' } }, 'Tasks · notes · money')
    )
  );
  body.setAttribute('role', 'listbox');

  const modal = openModal({
    hideHead: true,
    flushBody: true,
    className: 'modal--palette',
    label: 'Search CampusDesk',
    body: palette,
    onClose: () => {
      disposed = true;
      if (controller) controller.abort();
      searchModal = null;
    },
  });
  searchModal = modal;

  function setActive(index) {
    const buttons = [...body.querySelectorAll('[data-palette-item]')];
    if (!buttons.length) return;
    activeIndex = (index + buttons.length) % buttons.length;
    buttons.forEach((button, i) => {
      button.classList.toggle('is-active', i === activeIndex);
      button.setAttribute('aria-selected', i === activeIndex ? 'true' : 'false');
    });
    const active = buttons[activeIndex];
    if (active) active.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    if (disposed) return;
    const buttons = items.map((item) => paletteItem(item));
    body.replaceChildren(...buttons);
    if (!buttons.length) {
      body.appendChild(
        h(
          'div',
          { class: 'palette__empty' },
          query ? 'No matches. Try a shorter word.' : 'Type to search everything.'
        )
      );
    }
    setActive(0);
  }

  function section(label, list, out) {
    if (!list.length) return;
    out.push({ label });
    out.push(...list);
  }

  function renderCommands() {
    const out = [];
    const q = query.trim().toLowerCase();
    const matches = (item) => !q || item.label.toLowerCase().includes(q);
    section(
      'Create',
      CREATE_COMMANDS.filter(matches).map((item) => ({ ...item })),
      out
    );
    section(
      'Jump to',
      JUMP_COMMANDS.filter(matches).map((item) => ({ ...item })),
      out
    );
    items = out;
    render();
  }

  function renderSearch(data) {
    const out = [];
    const tasks = (data.tasks || []).map((task) => ({
      icon: 'check-circle',
      label: task.title,
      sub: `${task.subject || 'General'}${task.due_date ? ` · due ${task.due_date}` : ''}`,
      hint: task.status === 'done' ? 'Done' : task.priority,
      run: () => navigate(hrefFor('tasks', { task: task.id })),
    }));
    const notes = (data.notes || []).map((note) => ({
      icon: 'file-text',
      label: note.title || 'Untitled note',
      sub: `${note.folder || 'General'}${note.excerpt ? ` · ${note.excerpt.slice(0, 80)}` : ''}`,
      run: () => navigate(hrefFor('notes', { note: note.id })),
    }));
    const transactions = (data.transactions || []).map((tx) => ({
      icon: tx.kind === 'income' ? 'trending-up' : 'wallet',
      label: tx.title,
      sub: `${tx.kind === 'income' ? 'Income' : 'Expense'} · ${tx.occurred_on} · ${tx.category_name || 'Uncategorised'}`,
      run: () => navigate(hrefFor('finance', { tab: 'transactions', tx: tx.id })),
    }));
    section('Tasks', tasks, out);
    section('Notes', notes, out);
    section('Transactions', transactions, out);
    if (data.total) {
      out.push({
        icon: 'search',
        label: `See all results for “${query.trim()}”`,
        run: () => navigate(hrefFor('search', { q: query.trim() })),
      });
    }
    items = out;
    render();
  }

  const runSearch = debounce(async (value) => {
    const q = value.trim();
    if (!q) {
      renderCommands();
      return;
    }
    if (controller) controller.abort();
    controller = new AbortController();
    body.replaceChildren(h('div', { class: 'palette__empty' }, 'Searching…'));
    try {
      const data = await api.search(q, controller.signal);
      if (disposed) return;
      renderSearch(data);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (disposed) return;
      body.replaceChildren(
        h('div', { class: 'palette__empty' }, err.message || 'Search is unavailable right now.')
      );
    }
  }, 180);

  input.addEventListener('input', () => {
    query = input.value;
    if (!query.trim()) renderCommands();
    else runSearch(query);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(activeIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const active = body.querySelectorAll('[data-palette-item]')[activeIndex];
      if (active && active.__action) {
        closeSearch();
        setTimeout(() => active.__action(), 30);
      }
    }
  });

  renderCommands();
  setTimeout(() => input.focus(), 40);
  if (query) {
    input.value = query;
    runSearch(query);
  }
}

/* ------------------------------------------------------------------ *
 * Notifications
 * ------------------------------------------------------------------ */

const NOTIF_READ_KEY = 'campusdesk:notif-read';

function readNotificationIds() {
  try {
    const parsed = JSON.parse(localStorage.getItem(NOTIF_READ_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveNotificationIds(set) {
  try {
    localStorage.setItem(NOTIF_READ_KEY, JSON.stringify([...set].slice(-300)));
  } catch {
    /* private mode */
  }
}

function setNotificationDot(count) {
  const dot = document.getElementById('notification-dot');
  if (!dot) return;
  dot.hidden = count <= 0;
}

async function refreshNotifications() {
  try {
    const data = await api.notifications();
    const read = readNotificationIds();
    const unread = (data.items || []).filter((item) => !read.has(item.id)).length;
    setNotificationDot(unread);
    return data.items || [];
  } catch {
    setNotificationDot(0);
    return [];
  }
}

async function openNotifications() {
  const read = readNotificationIds();
  const modal = openModal({
    title: 'Notifications',
    subtitle: 'Things that need a look today',
    size: 'sm',
    body: h('div', { class: 'palette__empty' }, 'Checking your workspace…'),
    footer: [
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => {
            closeMenu();
            navigate('#/settings');
            modal.close();
          },
        },
        'Activity log'
      ),
    ],
  });

  const items = await refreshNotifications();
  if (!modal.dialog.isConnected) return;
  if (!items.length) {
    modal.setBody(
      h(
        'div',
        { class: 'notif-empty' },
        icon('check-circle', 'icon icon--lg'),
        h('p', { style: { marginTop: '8px', fontWeight: '600', color: 'var(--ink)' } }, 'All clear'),
        h('p', null, 'No overdue tasks, reminders or budget alerts right now.')
      )
    );
    return;
  }

  const list = h('div', { class: 'notif-list', role: 'list' });
  let unreadCount = 0;
  for (const item of items) {
    const unread = !read.has(item.id);
    if (unread) unreadCount++;
    list.appendChild(
      h(
        'button',
        {
          class: 'notif-item',
          type: 'button',
          role: 'listitem',
          onclick: () => {
            read.add(item.id);
            saveNotificationIds(read);
            modal.close();
            if (item.href) navigate(item.href);
          },
        },
        h('span', { class: `notif-item__dot notif-item__dot--${item.tone || 'info'}` }),
        h(
          'span',
          { class: 'notif-item__main' },
          h('span', { class: 'notif-item__title' }, item.title),
          h('span', { class: 'notif-item__detail' }, item.detail)
        ),
        unread ? h('span', { class: 'chip chip--sm chip--accent' }, 'New') : null
      )
    );
  }

  const footer = modal.dialog.querySelector('.modal__foot');
  if (footer) {
    footer.replaceChildren(
      unreadCount
        ? h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              type: 'button',
              onclick: () => {
                for (const item of items) read.add(item.id);
                saveNotificationIds(read);
                setNotificationDot(0);
                modal.close();
              },
            },
            'Mark all read'
          )
        : h('span', { class: 'modal__foot-info' }, 'You are all caught up.'),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => {
            modal.close();
            navigate('#/settings');
          },
        },
        'Activity log'
      )
    );
  }
  modal.setBody(list);
}

function showShortcuts() {
  const shortcuts = [
    ['Ctrl / ⌘ K', 'Search everything'],
    ['/', 'Search (when not typing)'],
    ['N', 'Open the New menu'],
    ['Shift N', 'New note'],
    ['E', 'Add expense'],
    ['G D', 'Go to overview'],
    ['G T', 'Go to tasks'],
    ['G F', 'Go to finance'],
    ['G N', 'Go to notes'],
    ['Esc', 'Close a dialog, menu or the sidebar'],
  ];
  openModal({
    title: 'Keyboard shortcuts',
    subtitle: 'A few keys that keep your hands on the work.',
    size: 'sm',
    body: h(
      'div',
      { class: 'shortcut-grid' },
      ...shortcuts.flatMap(([keys, label]) => [
        h('span', { class: 'shortcut' }, h('span', null, label)),
        h(
          'span',
          { class: 'shortcut', style: { justifyContent: 'flex-end' } },
          ...keys.split(' ').map((key) => h('kbd', null, key))
        ),
      ])
    ),
  });
}

/* ------------------------------------------------------------------ *
 * Keyboard
 * ------------------------------------------------------------------ */

let pendingG = false;
let pendingGTimer = null;

function hasOpenDialog() {
  return Boolean(document.querySelector('dialog.modal[open]'));
}

document.addEventListener('keydown', (event) => {
  const typing = isTypingTarget(event.target);
  const mod = event.ctrlKey || event.metaKey;

  if (mod && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch();
    return;
  }

  if (hasOpenDialog()) return;

  if (event.key === 'Escape') {
    if (isMenuOpen()) {
      closeMenu();
      return;
    }
    if (shell && shell.classList.contains('nav-open')) {
      event.preventDefault();
      closeSidebar();
    }
    return;
  }

  if (typing || event.altKey) {
    pendingG = false;
    return;
  }

  if (event.key === '/') {
    event.preventDefault();
    openSearch();
    return;
  }

  if (event.key === '?' && event.shiftKey) {
    event.preventDefault();
    showShortcuts();
    return;
  }

  if (event.key.toLowerCase() === 'g') {
    pendingG = true;
    clearTimeout(pendingGTimer);
    pendingGTimer = setTimeout(() => {
      pendingG = false;
    }, 1200);
    return;
  }

  if (pendingG) {
    const map = { d: '#/dashboard', t: '#/tasks', f: '#/finance', n: '#/notes', s: '#/settings' };
    const target = map[event.key.toLowerCase()];
    pendingG = false;
    clearTimeout(pendingGTimer);
    if (target) {
      event.preventDefault();
      navigate(target);
      return;
    }
  }

  if (event.key.toLowerCase() === 'n') {
    event.preventDefault();
    if (event.shiftKey) createBlankNote();
    else openQuickAdd();
    return;
  }

  if (event.key.toLowerCase() === 'e') {
    event.preventDefault();
    openTransaction({ defaults: { kind: 'expense', occurred_on: isoToday() } });
  }
});

/* ------------------------------------------------------------------ *
 * Shell wiring
 * ------------------------------------------------------------------ */

function wireShell() {
  hydrateIcons(document);
  paintProfile();

  const openBtn = document.getElementById('sidebar-open');
  const closeBtn = document.getElementById('sidebar-close');
  if (openBtn) {
    openBtn.setAttribute('aria-expanded', 'false');
    openBtn.addEventListener('click', openSidebar);
  }
  if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
  if (backdrop) backdrop.addEventListener('click', closeSidebar);

  for (const id of ['quick-add', 'quick-add-top', 'quick-add-mobile']) {
    const button = document.getElementById(id);
    if (button) button.addEventListener('click', () => openQuickAdd(button));
  }

  for (const id of ['search-trigger', 'search-trigger-side']) {
    const button = document.getElementById(id);
    if (button) button.addEventListener('click', () => openSearch());
  }
  const searchKbd = document.getElementById('search-kbd');
  if (searchKbd) searchKbd.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K';
  const topKbd = document.querySelector('.search-btn__kbd');
  if (topKbd) topKbd.textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';

  const notifications = document.getElementById('notifications-trigger');
  if (notifications) notifications.addEventListener('click', openNotifications);

  for (const id of ['theme-toggle', 'theme-toggle-top']) {
    const button = document.getElementById(id);
    if (!button) continue;
    button.addEventListener('click', async () => {
      const next = await store.toggleTheme();
      const topIcon = document.getElementById('theme-toggle-top');
      if (topIcon) {
        topIcon.replaceChildren(icon(next === 'dark' ? 'sun' : 'moon'));
      }
      if (button.id === 'theme-toggle') {
        const iconHost = button.querySelector('.theme-btn__icon');
        if (iconHost) iconHost.replaceChildren(icon(next === 'dark' ? 'sun' : 'moon'));
      }
    });
  }

  const profile = document.getElementById('profile-chip');
  if (profile) {
    profile.addEventListener('click', () => navigate('#/settings'));
    profile.style.cursor = 'pointer';
    profile.setAttribute('role', 'button');
    profile.setAttribute('tabindex', '0');
    profile.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        navigate('#/settings');
      }
    });
  }

  for (const link of document.querySelectorAll('.mobile-bar a')) {
    link.addEventListener('click', closeSidebar);
  }
}

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

async function boot() {
  wireShell();

  try {
    await store.load();
  } catch (err) {
    fill(
      viewRoot,
      errorState({
        title: 'CampusDesk could not reach its server',
        text: err && err.message ? err.message : 'Start the server with npm start, then try again.',
        onRetry: boot,
      })
    );
    return;
  }

  paintCounts();
  paintProfile();
  store.subscribe((state, reason) => {
    if (reason === 'ready' || reason === 'refresh' || reason === 'counters' || reason === 'settings') {
      paintCounts();
    }
    if (reason === 'ready' || reason === 'refresh' || reason === 'settings') {
      paintProfile();
    }
  });

  if (!location.hash) {
    try {
      history.replaceState(null, '', '#/dashboard');
    } catch {
      location.hash = '#/dashboard';
    }
  }

  window.addEventListener('hashchange', renderRoute);
  await renderRoute();
  refreshNotifications();
  setInterval(refreshNotifications, 5 * 60 * 1000);
}

boot();
