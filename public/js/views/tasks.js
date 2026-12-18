import { h, fill, debounce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { openMenu } from '../lib/menu.js';
import { confirmDialog } from '../lib/modal.js';
import { openTaskDialog } from '../dialogs/task-dialog.js';
import { taskRow } from '../lib/rows.js';
import { emptyState, errorState, segmented } from '../lib/ui.js';
import {
  isoToday,
  addDays,
  dueHint,
  monthLabel,
  shiftMonth,
  calendarDays,
  weekdayOrder,
  formatDate,
} from '../lib/format.js';

const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

const STATUS_COLUMNS = [
  { value: 'todo', label: 'To do', icon: 'circle-dashed' },
  { value: 'in_progress', label: 'In progress', icon: 'clock' },
  { value: 'done', label: 'Done', icon: 'check-circle' },
];

const PRIORITY_TONES = { high: 'var(--danger)', medium: 'var(--warning)', low: 'var(--success)' };

function cleanView(raw) {
  const value = String(raw || 'all');
  return VIEWS.some((view) => view.value === value) ? value : 'all';
}

function cleanDisplay(raw) {
  const value = String(raw || 'list');
  return ['list', 'board', 'calendar'].includes(value) ? value : 'list';
}

export async function render(container, ctx) {
  const today = store.today || isoToday();
  const state = {
    view: cleanView(ctx.query.get('view')),
    display: cleanDisplay(ctx.query.get('display')),
    q: ctx.query.get('q') || '',
    priority: ctx.query.get('priority') || '',
    list: ctx.query.get('list') || '',
    tag: ctx.query.get('tag') || '',
    sort: ctx.query.get('sort') || 'smart',
    month: /^\d{4}-\d{2}$/.test(ctx.query.get('month') || '') ? ctx.query.get('month') : today.slice(0, 7),
    tasks: [],
    total: 0,
    loading: true,
    error: null,
  };

  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const subtitle = h('p', { class: 'view__sub' }, 'Loading your tasks…');
  const header = h(
    'div',
    { class: 'view__header' },
    h('div', { class: 'view__heading' }, h('h2', { class: 'view__title' }, 'Tasks'), subtitle),
    h(
      'div',
      { class: 'view__actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ctx.showShortcuts() },
        icon('command'),
        'Shortcuts'
      ),
      h(
        'button',
        {
          class: 'btn btn--primary',
          type: 'button',
          onclick: () => createTask({ due_date: state.view === 'today' ? today : null }),
        },
        icon('plus'),
        'New task'
      )
    )
  );

  const viewTabs = segmented(
    VIEWS.map((item) => ({ value: item.value, label: item.label })),
    state.view,
    (value) => {
      state.view = value;
      syncHash();
      load();
    },
    { ariaLabel: 'Task view', className: 'segmented--scroll' }
  );

  const displaySwitch = segmented(
    [
      { value: 'list', label: 'List', icon: 'list' },
      { value: 'board', label: 'Board', icon: 'columns' },
      { value: 'calendar', label: 'Calendar', icon: 'calendar-days' },
    ],
    state.display,
    (value) => {
      state.display = value;
      displaySwitch.setValue(value);
      calendarNav.hidden = value !== 'calendar';
      syncHash();
      load();
    },
    { ariaLabel: 'Layout' }
  );

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search tasks…',
    'aria-label': 'Search tasks',
    value: state.q,
    autocomplete: 'off',
  });

  const prioritySelect = h(
    'select',
    { class: 'select', 'aria-label': 'Filter by priority' },
    h('option', { value: '' }, 'Any priority'),
    h('option', { value: 'high' }, 'High'),
    h('option', { value: 'medium' }, 'Medium'),
    h('option', { value: 'low' }, 'Low')
  );
  prioritySelect.value = state.priority;

  const listSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Filter by list' },
    h('option', { value: '' }, 'All lists'),
    ...(store.tasksMeta.lists || []).map((name) =>
      h('option', { value: name, selected: name === state.list }, name)
    )
  );
  if (state.list && !(store.tasksMeta.lists || []).includes(state.list)) {
    listSelect.appendChild(h('option', { value: state.list, selected: true }, state.list));
  }
  listSelect.value = state.list;

  const tagSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Filter by tag' },
    h('option', { value: '' }, 'Any tag'),
    ...(store.tasksMeta.tags || []).map((tag) =>
      h('option', { value: tag, selected: tag === state.tag }, tag)
    )
  );
  tagSelect.value = state.tag;

  const sortSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Sort tasks' },
    h('option', { value: 'smart' }, 'Smart order'),
    h('option', { value: 'due' }, 'Due date'),
    h('option', { value: 'priority' }, 'Priority'),
    h('option', { value: 'created' }, 'Newest'),
    h('option', { value: 'updated' }, 'Recently updated'),
    h('option', { value: 'title' }, 'Title')
  );
  sortSelect.value = state.sort;

  const resetButton = h(
    'button',
    {
      class: 'btn btn--ghost btn--sm',
      type: 'button',
      hidden: true,
      onclick: () => {
        state.q = '';
        state.priority = '';
        state.list = '';
        state.tag = '';
        searchInput.value = '';
        prioritySelect.value = '';
        listSelect.value = '';
        tagSelect.value = '';
        syncHash();
        load();
      },
    },
    icon('x'),
    'Clear filters'
  );

  const calendarNav = h(
    'div',
    { class: 'toolbar', hidden: state.display !== 'calendar', style: { gap: '6px' } },
    h(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) },
      icon('chevron-left')
    ),
    h('span', { class: 'calendar-title', style: { minWidth: '130px', textAlign: 'center' } }, monthLabel(state.month)),
    h(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': 'Next month', onclick: () => moveMonth(1) },
      icon('chevron-right')
    ),
    h(
      'button',
      {
        class: 'btn btn--sm btn--ghost',
        type: 'button',
        onclick: () => {
          state.month = (store.today || isoToday()).slice(0, 7);
          syncHash();
          load();
        },
      },
      'Today'
    )
  );

  const monthLabelEl = calendarNav.querySelector('.calendar-title');

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    viewTabs,
    h('span', { class: 'toolbar__divider' }),
    displaySwitch,
    h('span', { class: 'spacer' }),
    h('div', { class: 'input-icon', style: { minWidth: '190px', flex: '1 1 190px' } }, icon('search'), searchInput),
    prioritySelect,
    listSelect,
    tagSelect,
    sortSelect,
    resetButton
  );

  const content = h('div', { class: 'stack' });
  const controls = h('div', { class: 'toolbar' }, calendarNav);
  view.append(header, toolbar, monthLabelEl ? controls : null, content);

  const runSearch = debounce(() => {
    state.q = searchInput.value.trim();
    syncHash();
    load();
  }, 260);

  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      searchInput.value = '';
      runSearch.cancel();
      state.q = '';
      syncHash();
      load();
    }
  });
  prioritySelect.addEventListener('change', () => {
    state.priority = prioritySelect.value;
    syncHash();
    load();
  });
  listSelect.addEventListener('change', () => {
    state.list = listSelect.value;
    syncHash();
    load();
  });
  tagSelect.addEventListener('change', () => {
    state.tag = tagSelect.value;
    syncHash();
    load();
  });
  sortSelect.addEventListener('change', () => {
    state.sort = sortSelect.value;
    syncHash();
    load();
  });

  function syncHash() {
    const params = {
      view: state.view !== 'all' ? state.view : '',
      display: state.display !== 'list' ? state.display : '',
      q: state.q,
      priority: state.priority,
      list: state.list,
      tag: state.tag,
      sort: state.sort !== 'smart' ? state.sort : '',
      month: state.display === 'calendar' ? state.month : '',
    };
    try {
      history.replaceState(null, '', ctx.hrefFor('tasks', params));
    } catch {
      /* ignore */
    }
  }

  function moveMonth(delta) {
    state.month = shiftMonth(state.month, delta);
    if (monthLabelEl) monthLabelEl.textContent = monthLabel(state.month);
    syncHash();
    load();
  }

  function createTask(defaults = {}) {
    openTaskDialog({
      defaults: {
        subject: state.list || store.settings.task_list || 'General',
        ...defaults,
      },
      onSaved: () => {
        store.refresh();
        load();
      },
    });
  }

  function openTask(task) {
    openTaskDialog({
      task,
      onSaved: () => {
        store.refresh();
        load();
      },
      onDeleted: () => {
        store.refresh();
        load();
      },
    });
  }

  async function toggleTask(task) {
    const completing = task.status !== 'done';
    try {
      const result = await api.updateTask(task.id, { status: completing ? 'done' : 'todo' });
      if (completing && result.next_task_id) {
        toast.info('Task completed — the next occurrence is scheduled.');
      } else {
        toast.undo(completing ? 'Task completed' : 'Task reopened', async () => {
          try {
            await api.updateTask(task.id, { status: completing ? 'todo' : 'done' });
            store.refresh();
            load();
          } catch (err) {
            toastError(err);
          }
        });
      }
      await store.refresh();
      load();
    } catch (err) {
      toastError(err);
    }
  }

  async function patchTask(task, patch, message) {
    try {
      await api.updateTask(task.id, patch);
      if (message) toast.success(message);
      await store.refresh();
      load();
    } catch (err) {
      toastError(err);
    }
  }

  async function removeTask(task) {
    const ok = await confirmDialog({
      title: 'Delete this task?',
      message: `“${task.title}” will be removed.`,
      detail: task.repeat_rule && task.repeat_rule !== 'none' ? 'The completed copies stay in your history.' : '',
      confirmLabel: 'Delete task',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteTask(task.id);
      toast.success('Task deleted');
      await store.refresh();
      load();
    } catch (err) {
      toastError(err);
    }
  }

  function openTaskMenu(task, anchor) {
    const done = task.status === 'done';
    openMenu(
      anchor,
      [
        { icon: 'pencil', label: 'Edit task', onClick: () => openTask(task) },
        {
          icon: done ? 'rotate-ccw' : 'check',
          label: done ? 'Reopen task' : 'Mark complete',
          onClick: () => toggleTask(task),
        },
        task.status !== 'in_progress' && !done
          ? { icon: 'clock', label: 'Start working', onClick: () => patchTask(task, { status: 'in_progress' }, 'Moved to In progress') }
          : null,
        { icon: 'calendar', label: 'Schedule today', onClick: () => patchTask(task, { due_date: isoToday() }, 'Scheduled for today') },
        { icon: 'arrow-right', label: 'Move to tomorrow', onClick: () => patchTask(task, { due_date: addDays(isoToday(), 1) }, 'Moved to tomorrow') },
        { separator: true },
        task.note_id
          ? { icon: 'file-text', label: 'Open linked note', onClick: () => ctx.openNote(task.note_id) }
          : null,
        {
          icon: 'archive',
          label: task.archived ? 'Restore from archive' : 'Archive task',
          onClick: () => patchTask(task, { archived: !task.archived }, task.archived ? 'Task restored' : 'Task archived'),
        },
        { icon: 'trash', label: 'Delete task', danger: true, onClick: () => removeTask(task) },
      ],
      { align: 'end', label: `Actions for ${task.title}` }
    );
  }

  function updateSubtitle() {
    const meta = store.tasksMeta.counts || {};
    if (state.loading && !state.tasks.length) {
      subtitle.textContent = 'Loading your tasks…';
      return;
    }
    const open = Number(meta.open) || 0;
    const overdue = Number(meta.overdue) || 0;
    const totalText = `${state.total} ${state.total === 1 ? 'task' : 'tasks'} in this view`;
    subtitle.textContent =
      state.view === 'all'
        ? `${open} open${overdue ? `, ${overdue} overdue` : ''} · ${totalText}`
        : totalText;
  }

  function paint() {
    updateSubtitle();
    resetButton.hidden = !(state.q || state.priority || state.list || state.tag);

    if (state.loading && !state.tasks.length) {
      fill(
        content,
        h(
          'div',
          { class: 'stack', 'aria-busy': 'true' },
          h('div', { class: 'skeleton skeleton--panel' })
        )
      );
      return;
    }
    if (state.error) {
      fill(content, errorState({ title: 'Could not load your tasks', text: state.error, onRetry: load }));
      return;
    }
    if (state.display === 'calendar') {
      paintCalendar();
      return;
    }
    if (state.display === 'board') {
      paintBoard();
      return;
    }
    paintList();
  }

  function paintList() {
    if (!state.tasks.length) {
      fill(
        content,
        h(
          'div',
          { class: 'card' },
          emptyState({
            icon: state.view === 'archived' ? 'archive' : 'check-circle',
            title: state.view === 'completed' ? 'Nothing completed yet' : 'No tasks match this view',
            text:
              state.q || state.priority || state.list || state.tag
                ? 'Try clearing a filter or searching for something else.'
                : 'Capture the next thing on your mind and it will show up here.',
            actions: h(
              'button',
              {
                class: 'btn btn--primary',
                type: 'button',
                onclick: () => createTask({ due_date: state.view === 'today' ? today : null }),
              },
              icon('plus'),
              'New task'
            ),
          })
        )
      );
      return;
    }

    const card = h('section', { class: 'card list-card' });
    const groups = groupTasks(state.tasks);
    for (const group of groups) {
      const wrap = h('div', { class: 'list-group' });
      wrap.appendChild(
        h(
          'div',
          { class: `group-head ${group.tone === 'danger' ? 'group-head--danger' : ''}` },
          group.label,
          h('span', { class: 'group-head__count' }, String(group.items.length))
        )
      );
      for (const task of group.items) {
        wrap.appendChild(
          taskRow(task, {
            onOpen: openTask,
            onToggle: toggleTask,
            onMenu: openTaskMenu,
            showPriority: true,
          })
        );
      }
      card.appendChild(wrap);
    }
    fill(content, card);
  }

  function groupTasks(tasks) {
    const todayIso = isoToday();
    const tomorrow = addDays(todayIso, 1);
    const weekEnd = addDays(todayIso, 7);
    const groups = new Map();

    function push(key, label, tone, task) {
      if (!groups.has(key)) groups.set(key, { label, tone, items: [] });
      groups.get(key).items.push(task);
    }

    if (state.view === 'completed') {
      for (const task of tasks) {
        const label = task.done_on ? formatDate(task.done_on) : 'Completed';
        push(`done-${label}`, label, '', task);
      }
      return [...groups.values()];
    }

    for (const task of tasks) {
      if (task.archived) push('archived', 'Archived', '', task);
      else if (task.status === 'done') push('done', 'Completed', '', task);
      else if (!task.due_date) push('nodate', 'No due date', '', task);
      else if (task.due_date < todayIso) push('overdue', 'Overdue', 'danger', task);
      else if (task.due_date === todayIso) push('today', 'Today', '', task);
      else if (task.due_date === tomorrow) push('tomorrow', 'Tomorrow', '', task);
      else if (task.due_date <= weekEnd) push('week', 'Next 7 days', '', task);
      else push('later', 'Later', '', task);
    }

    const order = ['overdue', 'today', 'tomorrow', 'week', 'later', 'nodate', 'done', 'archived'];
    return order.filter((key) => groups.has(key)).map((key) => groups.get(key));
  }

  function paintBoard() {
    const board = h('div', { class: 'board', role: 'list' });
    for (const column of STATUS_COLUMNS) {
      const items = state.tasks.filter((task) => (task.status || 'todo') === column.value);
      const col = h(
        'section',
        { class: 'board-col', 'data-status': column.value, 'aria-label': column.label },
        h(
          'header',
          { class: 'board-col__head' },
          icon(column.icon),
          h('span', null, column.label),
          h('span', { class: 'board-col__count' }, String(items.length))
        )
      );

      for (const task of items) {
        const cardEl = boardCard(task);
        col.appendChild(cardEl);
      }
      if (!items.length) {
        col.appendChild(h('p', { class: 'board-empty' }, column.value === 'done' ? 'Nothing completed yet' : 'Drop a task here'));
      }
      col.appendChild(
        h(
          'button',
          {
            class: 'board-add',
            type: 'button',
            onclick: () =>
              createTask({
                due_date: column.value === 'done' ? null : today,
                status: column.value,
              }),
          },
          icon('plus'),
          'Add task'
        )
      );
      board.appendChild(col);
    }

    board.addEventListener('dragover', (event) => {
      const col = event.target.closest('.board-col');
      if (!col) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      for (const other of board.querySelectorAll('.board-col.is-over')) {
        if (other !== col) other.classList.remove('is-over');
      }
      col.classList.add('is-over');
    });
    board.addEventListener('dragleave', (event) => {
      const col = event.target.closest('.board-col');
      if (col && !col.contains(event.relatedTarget)) col.classList.remove('is-over');
    });
    board.addEventListener('drop', async (event) => {
      const col = event.target.closest('.board-col');
      if (!col) return;
      event.preventDefault();
      col.classList.remove('is-over');
      const id = Number(event.dataTransfer.getData('text/plain'));
      const task = state.tasks.find((item) => item.id === id);
      if (!task || (task.status || 'todo') === col.dataset.status) return;
      await patchTask(task, { status: col.dataset.status }, `Moved to ${STATUS_COLUMNS.find((c) => c.value === col.dataset.status).label}`);
    });

    fill(content, board);
  }

  function boardCard(task) {
    const done = task.status === 'done';
    const hint = task.status === 'done' ? null : dueHint(task.due_date);
    const cardEl = h(
      'article',
      {
        class: `board-card ${done ? 'is-done' : ''}`,
        draggable: 'true',
        tabindex: '0',
        role: 'listitem',
        'aria-label': `${task.title}. Open task details.`,
        onclick: (event) => {
          if (event.target.closest('button')) return;
          openTask(task);
        },
        onkeydown: (event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openTask(task);
          }
        },
      },
      h('span', { class: 'board-card__title' }, task.title),
      task.description ? h('span', { class: 'task-desc' }, task.description) : null,
      h(
        'span',
        { class: 'board-card__meta' },
        hint
          ? h(
              'span',
              { class: 'row', style: { gap: '4px', color: hint.tone === 'danger' ? 'var(--danger)' : undefined } },
              icon('calendar'),
              hint.text
            )
          : null,
        task.subject ? h('span', { class: 'row', style: { gap: '4px' } }, icon('folder'), task.subject) : null,
        task.subtask_total ? h('span', { class: 'row', style: { gap: '4px' } }, icon('check-square'), `${task.subtask_done}/${task.subtask_total}`) : null
      ),
      h(
        'span',
        { class: 'board-card__foot' },
        task.priority ? h('span', { class: `priority priority--${task.priority}` }, h('span', { class: 'dot' }), task.priority) : null,
        ...(task.tags || []).slice(0, 2).map((tag) => h('span', { class: 'tag' }, tag)),
        h(
          'button',
          {
            class: 'icon-btn icon-btn--ghost',
            type: 'button',
            style: { marginLeft: 'auto', width: '24px', height: '24px' },
            'aria-label': `Actions for ${task.title}`,
            onclick: (event) => {
              event.stopPropagation();
              openTaskMenu(task, event.currentTarget);
            },
          },
          icon('more-horizontal', 'icon icon--sm')
        )
      )
    );
    cardEl.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData('text/plain', String(task.id));
      event.dataTransfer.effectAllowed = 'move';
      cardEl.classList.add('is-dragging');
    });
    cardEl.addEventListener('dragend', () => cardEl.classList.remove('is-dragging'));
    return cardEl;
  }

  function paintCalendar() {
    const days = calendarDays(state.month);
    const byDate = new Map();
    for (const task of state.tasks) {
      if (!task.due_date) continue;
      if (!byDate.has(task.due_date)) byDate.set(task.due_date, []);
      byDate.get(task.due_date).push(task);
    }
    for (const list of byDate.values()) {
      list.sort((a, b) => {
        const doneDelta = Number(a.status === 'done') - Number(b.status === 'done');
        if (doneDelta) return doneDelta;
        const weight = { high: 0, medium: 1, low: 2 };
        return (weight[a.priority] ?? 1) - (weight[b.priority] ?? 1);
      });
    }

    const card = h('section', { class: 'card calendar-card' });
    const weekdays = h('div', { class: 'calendar-weekdays' });
    for (const label of weekdayOrder()) weekdays.appendChild(h('span', null, label));
    card.appendChild(weekdays);

    const grid = h('div', { class: 'calendar-grid' });
    for (const day of days) {
      const items = byDate.get(day.iso) || [];
      const cell = h(
        'div',
        {
          class: `cal-day ${day.inMonth ? '' : 'cal-day--outside'} ${day.isToday ? 'cal-day--today' : ''}`,
          'aria-label': `${formatDate(day.iso, { withWeekday: false })}${items.length ? `, ${items.length} task${items.length === 1 ? '' : 's'}` : ''}`,
        },
        h(
          'div',
          { class: 'cal-day__head' },
          h('span', { class: 'cal-day__num' }, String(day.day)),
          h(
            'button',
            {
              class: 'cal-day__add',
              type: 'button',
              'aria-label': `Add task on ${formatDate(day.iso, { withWeekday: false })}`,
              onclick: (event) => {
                event.stopPropagation();
                createTask({ due_date: day.iso });
              },
            },
            icon('plus', 'icon icon--xs')
          )
        )
      );
      for (const task of items.slice(0, 3)) {
        cell.appendChild(
          h(
            'button',
            {
              class: `cal-task ${task.status === 'done' ? 'cal-task--done' : ''}`,
              type: 'button',
              title: task.title,
              onclick: () => openTask(task),
            },
            h('span', { class: 'dot', style: { background: PRIORITY_TONES[task.priority] || 'var(--faint)' } }),
            h('span', null, task.title)
          )
        );
      }
      if (items.length > 3) {
        cell.appendChild(h('span', { class: 'cal-more' }, `+${items.length - 3} more`));
      }
      grid.appendChild(cell);
    }
    card.appendChild(h('div', { class: 'calendar-scroll' }, grid));
    card.appendChild(
      h(
        'div',
        { class: 'calendar-legend' },
        h('span', { class: 'row', style: { gap: '5px' } }, h('span', { class: 'dot', style: { background: 'var(--danger)' } }), 'High priority'),
        h('span', { class: 'row', style: { gap: '5px' } }, h('span', { class: 'dot', style: { background: 'var(--warning)' } }), 'Medium'),
        h('span', { class: 'row', style: { gap: '5px' } }, h('span', { class: 'dot', style: { background: 'var(--success)' } }), 'Low'),
        h('span', { style: { marginLeft: 'auto' } }, 'Click a task to edit it')
      )
    );
    fill(content, card);
  }

  async function load() {
    state.loading = true;
    paint();
    try {
      const filters = {
        q: state.q,
        priority: state.priority,
        list: state.list,
        tag: state.tag,
      };
      let data;
      if (state.display === 'calendar') {
        const days = calendarDays(state.month);
        data = await api.tasks({
          ...filters,
          view: 'all',
          from: days[0].iso,
          to: days[days.length - 1].iso,
          limit: 900,
          sort: 'due',
        });
      } else {
        data = await api.tasks({
          ...filters,
          view: state.view,
          limit: 600,
          sort: state.sort,
        });
      }
      state.tasks = data.items || [];
      state.total = Number(data.total) || state.tasks.length;
      state.error = null;
    } catch (err) {
      state.error = err.message || 'Please try again.';
    } finally {
      state.loading = false;
      paint();
    }
  }

  await load();

  // Deep link from global search: open the requested task once.
  const focusId = Number(ctx.query.get('task'));
  if (focusId) {
    openTask({ id: focusId });
    const params = {
      view: state.view !== 'all' ? state.view : '',
      display: state.display !== 'list' ? state.display : '',
      q: state.q,
      priority: state.priority,
      list: state.list,
      tag: state.tag,
      sort: state.sort !== 'smart' ? state.sort : '',
      month: state.display === 'calendar' ? state.month : '',
    };
    try {
      history.replaceState(null, '', ctx.hrefFor('tasks', params));
    } catch {
      /* ignore */
    }
  }

  return () => {
    runSearch.cancel();
  };
}
