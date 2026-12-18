import { h, fill } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { openTaskDialog } from '../dialogs/task-dialog.js';
import { openTransactionDialog } from '../dialogs/transaction-dialog.js';
import {
  money,
  monthLabel,
  greeting,
  formatDateLong,
  relativeTime,
  isoToday,
  excerpt,
} from '../lib/format.js';
import { card, emptyState, loadingBlock, errorState, statCard, progressBar, tagList } from '../lib/ui.js';
import { taskRow, transactionRow, noteMiniRow } from '../lib/rows.js';
import { monthlyBars, donut, legend, weekBars } from '../lib/charts.js';

function percentDelta(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function budgetHint(budget) {
  if (budget.percent >= 100) return `Over by ${money(Math.abs(budget.remaining))}`;
  return `${money(budget.remaining)} left`;
}

export async function render(container, ctx) {
  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const today = store.today || isoToday();
  const state = { month: ctx.query.get('month') || today.slice(0, 7) };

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

  function openTransaction(tx) {
    openTransactionDialog({
      transaction: tx,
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

  async function load() {
    if (!view.isConnected && container.firstChild !== view) return;
    const host = h('div', { class: 'stack' });
    if (!view.querySelector('.dashboard-grid') && !view.querySelector('.hero')) {
      fill(view, loadingBlock({ rows: 3 }));
    }
    try {
      const data = await api.dashboard(state.month);
      renderDashboard(data, host);
      fill(view, host);
    } catch (err) {
      fill(
        view,
        errorState({
          title: 'Could not load your overview',
          text: err.message || 'Please try again.',
          onRetry: load,
        })
      );
    }
  }

  function renderDashboard(data, host) {
    const { tasks, finance, notes } = data;
    const month = data.month;
    const income = finance.totals.income;
    const expense = finance.totals.expense;
    const net = finance.totals.net;
    const expenseDelta = percentDelta(expense, finance.previous.expense);
    const incomeDelta = percentDelta(income, finance.previous.income);
    const weekTotal = tasks.week.reduce((sum, day) => sum + day.done, 0);
    const avgPerDay = Math.round((weekTotal / 7) * 10) / 10;
    const openCount = tasks.counts.open;
    const overdueCount = tasks.counts.overdue;

    const hero = h(
      'div',
      { class: 'hero' },
      h(
        'div',
        { class: 'hero__greeting' },
        h('span', { class: 'hero__eyebrow' }, formatDateLong(today)),
        h('h2', { class: 'hero__title' }, greeting().phrase),
        h(
          'p',
          { class: 'hero__sub' },
          openCount === 0
            ? 'Your task list is clear. Enjoy the breathing room.'
            : `${openCount} open ${openCount === 1 ? 'task' : 'tasks'}${overdueCount ? `, ${overdueCount} overdue` : ''}. ${tasks.counts.completedToday} done today.`
        )
      ),
      h(
        'div',
        { class: 'hero__actions' },
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            onclick: () =>
              openTaskDialog({
                defaults: { due_date: today },
                onSaved: () => {
                  store.refresh();
                  load();
                },
              }),
          },
          icon('plus'),
          'New task'
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () =>
              openTransactionDialog({
                defaults: { kind: 'expense', occurred_on: today },
                onSaved: () => {
                  store.refresh();
                  load();
                },
              }),
          },
          icon('wallet'),
          'Add expense'
        )
      )
    );

    const stats = h(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: 'Open tasks',
        value: String(openCount),
        hint: `${tasks.counts.completedToday} completed today`,
        iconName: 'check-circle',
        tone: 'accent',
      }),
      statCard({
        label: 'Overdue',
        value: String(overdueCount),
        hint: overdueCount ? 'Needs attention' : 'All caught up',
        iconName: 'alert-triangle',
        tone: overdueCount ? 'danger' : '',
      }),
      statCard({
        label: `Income · ${monthLabel(month, { short: true })}`,
        value: money(income, { compact: true }),
        hint: incomeDelta === null ? 'Nothing recorded yet' : `${incomeDelta >= 0 ? '+' : ''}${incomeDelta}% vs last month`,
        iconName: 'trending-up',
        tone: 'income',
        delta: incomeDelta,
      }),
      statCard({
        label: `Spent · ${monthLabel(month, { short: true })}`,
        value: money(expense, { compact: true }),
        hint: `Net ${money(net)}`,
        iconName: 'wallet',
        tone: expenseDelta !== null && expenseDelta > 0 ? 'warning' : '',
        delta: expenseDelta,
      })
    );

    const left = h('div', { class: 'dashboard-col' });
    const right = h('div', { class: 'dashboard-col dashboard-col--side' });

    if (overdueCount > 0) {
      left.appendChild(
        h(
          'div',
          { class: 'overdue-banner' },
          icon('alert-triangle'),
          h(
            'span',
            null,
            h('strong', null, `${overdueCount} overdue ${overdueCount === 1 ? 'task' : 'tasks'}.`),
            ' A short review now keeps the rest of the week calm.'
          ),
          h(
            'a',
            { class: 'btn btn--sm', href: '#/tasks?view=overdue' },
            'Review'
          )
        )
      );
    }

    // Today
    const todayCard = card({
      title: 'Today',
      subtitle: tasks.today.length
        ? `${tasks.today.length} ${tasks.today.length === 1 ? 'task' : 'tasks'} on your plate`
        : 'Nothing scheduled',
      actions: h('a', { class: 'card-link small', href: '#/tasks?view=today' }, 'View all'),
      flush: true,
      className: 'list-card',
    });
    if (tasks.today.length) {
      for (const task of tasks.today) {
        todayCard.appendChild(
          taskRow(task, {
            onOpen: openTask,
            onToggle: toggleTask,
            showList: false,
          })
        );
      }
    } else {
      todayCard.appendChild(
        h(
          'div',
          { class: 'section-empty' },
          'No tasks due today. ',
          h(
            'button',
            {
              class: 'card-link',
              type: 'button',
              onclick: () =>
                openTaskDialog({
                  defaults: { due_date: today },
                  onSaved: () => {
                    store.refresh();
                    load();
                  },
                }),
            },
            'Plan one'
          )
        )
      );
    }
    left.appendChild(todayCard);

    // Upcoming
    const upcomingCard = card({
      title: 'Coming up',
      subtitle: 'The next two weeks',
      actions: h('a', { class: 'card-link small', href: '#/tasks?view=upcoming' }, 'View all'),
      flush: true,
      className: 'list-card',
    });
    if (tasks.upcoming.length) {
      for (const task of tasks.upcoming.slice(0, 6)) {
        upcomingCard.appendChild(
          taskRow(task, {
            onOpen: openTask,
            onToggle: toggleTask,
            showList: false,
            showPriority: false,
          })
        );
      }
    } else {
      upcomingCard.appendChild(h('div', { class: 'section-empty' }, 'Nothing due in the next two weeks.'));
    }
    left.appendChild(upcomingCard);

    // Productivity
    const productivity = card({
      title: 'This week',
      subtitle: `${weekTotal} ${weekTotal === 1 ? 'task' : 'tasks'} completed · ${avgPerDay}/day`,
      body: h(
        'div',
        { class: 'stack', style: { gap: '14px' } },
        weekBars(tasks.week),
        h(
          'div',
          { class: 'row', style: { justifyContent: 'space-between', fontSize: '11.5px' } },
          h('span', { class: 'muted' }, 'A smaller, steadier rhythm beats a heroic Monday.'),
          h('span', { class: 'faint' }, `${tasks.counts.done} done all time`)
        )
      ),
    });
    left.appendChild(productivity);

    // Cash flow
    const cash = card({
      title: 'Cash flow',
      subtitle: 'Income and spending over six months',
      actions: h('a', { class: 'card-link small', href: '#/finance?tab=transactions' }, 'Transactions'),
      body: h(
        'div',
        { class: 'stack', style: { gap: '8px' } },
        monthlyBars(finance.monthly),
        h(
          'div',
          { class: 'row', style: { gap: '16px', fontSize: '11px', color: 'var(--muted)' } },
          h('span', { class: 'row', style: { gap: '5px' } }, h('span', { class: 'swatch', style: { background: 'var(--accent)' } }), 'Income'),
          h(
            'span',
            { class: 'row', style: { gap: '5px' } },
            h('span', { class: 'swatch', style: { background: 'color-mix(in srgb, var(--accent) 30%, var(--line))' } }),
            'Spending'
          )
        )
      ),
    });
    left.appendChild(cash);

    // Spending breakdown
    const categorySegments = finance.byCategory.map((row) => ({
      name: row.name,
      value: row.total,
      color: row.color,
      display: money(row.total),
    }));
    const spending = card({
      title: 'Where it went',
      subtitle: monthLabel(month),
      actions: h('a', { class: 'card-link small', href: '#/finance?tab=overview' }, 'Details'),
      body:
        categorySegments.length > 0
          ? h(
              'div',
              { class: 'spend-breakdown' },
              donut(categorySegments, {
                centerValue: money(finance.totals.expense, { compact: true }),
                centerLabel: 'Spent',
              }),
              legend(categorySegments, { max: 5, total: finance.totals.expense })
            )
          : emptyState({
              icon: 'wallet',
              title: 'No spending yet',
              text: 'Add an expense to see where your money goes.',
              actions: h(
                'button',
                {
                  class: 'btn btn--sm',
                  type: 'button',
                  onclick: () =>
                    openTransactionDialog({
                      defaults: { kind: 'expense', occurred_on: today },
                      onSaved: () => {
                        store.refresh();
                        load();
                      },
                    }),
                },
                'Add expense'
              ),
            }),
    });
    right.appendChild(spending);

    // Recent transactions
    const recent = card({
      title: 'Recent money',
      subtitle: `${finance.totals.count} ${finance.totals.count === 1 ? 'record' : 'records'} in ${monthLabel(month, { short: true })}`,
      actions: h('a', { class: 'card-link small', href: '#/finance?tab=transactions' }, 'View all'),
      flush: true,
      className: 'list-card',
    });
    if (finance.recent.length) {
      for (const tx of finance.recent) {
        recent.appendChild(transactionRow(tx, { onOpen: openTransaction, showDate: true, compact: true }));
      }
    } else {
      recent.appendChild(h('div', { class: 'section-empty' }, 'No transactions this month yet.'));
    }
    right.appendChild(recent);

    // Recent notes
    const recentNotes = card({
      title: 'Recent notes',
      subtitle: 'Pick up where you left off',
      actions: h('a', { class: 'card-link small', href: '#/notes' }, 'All notes'),
      flush: true,
      className: 'list-card',
    });
    if (notes.length) {
      for (const note of notes) {
        recentNotes.appendChild(
          noteMiniRow(note, () => {
            location.hash = `#/notes?note=${note.id}`;
          })
        );
      }
    } else {
      recentNotes.appendChild(
        h(
          'div',
          { class: 'section-empty' },
          'No notes yet. ',
          h(
            'button',
            {
              class: 'card-link',
              type: 'button',
              onclick: async () => {
                try {
                  const note = await api.createNote({ title: '', content: '', folder: 'General' });
                  await store.refresh();
                  location.hash = `#/notes?note=${note.id}`;
                } catch (err) {
                  toastError(err);
                }
              },
            },
            'Start writing'
          )
        )
      );
    }
    right.appendChild(recentNotes);

    // Goals
    if (finance.goals.length) {
      const goalsCard = card({
        title: 'Savings goals',
        subtitle: 'Small amounts, consistently',
        actions: h('a', { class: 'card-link small', href: '#/finance?tab=goals' }, 'Manage'),
        body: h(
          'div',
          { class: 'stack', style: { gap: '14px' } },
          ...finance.goals.slice(0, 3).map((goal) =>
            h(
              'div',
              { class: 'stack', style: { gap: '6px' } },
              h(
                'div',
                { class: 'row', style: { justifyContent: 'space-between' } },
                h('span', { class: 'small', style: { fontWeight: '600' } }, goal.name),
                h('span', { class: 'small muted tabular' }, `${money(goal.saved)} of ${money(goal.target)}`)
              ),
              progressBar(goal.percent, { tone: goal.percent >= 100 ? 'success' : '' })
            )
          )
        ),
      });
      right.appendChild(goalsCard);
    }

    // Budget watch
    if (finance.budgets.length) {
      const budgetsCard = card({
        title: 'Budget watch',
        subtitle: monthLabel(month, { short: true }),
        actions: h('a', { class: 'card-link small', href: '#/finance?tab=budgets' }, 'Edit'),
        flush: true,
      });
      for (const budget of finance.budgets.slice(0, 4)) {
        budgetsCard.appendChild(
          h(
            'div',
            { class: `budget-row ${budget.percent >= 100 ? 'budget-row--over' : ''}` },
            h(
              'span',
              { class: 'budget-row__name' },
              h('span', {
                class: 'swatch',
                style: { background: budget.category_color || 'var(--accent)' },
              }),
              h('span', null, budget.category_name)
            ),
            h(
              'span',
              { class: 'budget-row__bar' },
              progressBar(budget.percent, {
                tone: budget.percent >= 100 ? 'danger' : budget.percent >= 80 ? 'warning' : '',
              }),
              h(
                'span',
                { class: 'budget-row__values' },
                h('span', null, `${money(budget.spent)} spent`),
                h('span', null, budgetHint(budget))
              )
            ),
            h('span', { class: 'budget-row__percent' }, `${budget.percent}%`)
          )
        );
      }
      right.appendChild(budgetsCard);
    }

    // Reminders (only when they exist, to avoid clutter)
    if (tasks.reminders.length) {
      const remindersCard = card({
        title: 'Reminders',
        subtitle: 'Due now',
        flush: true,
        className: 'list-card',
      });
      for (const task of tasks.reminders) {
        remindersCard.appendChild(
          taskRow(task, {
            onOpen: openTask,
            onToggle: toggleTask,
            showList: false,
            showPriority: false,
          })
        );
      }
      right.appendChild(remindersCard);
    }

    const grid = h('div', { class: 'dashboard-grid' }, left, right);
    host.replaceChildren(hero, stats, grid);
  }

  await load();
  return () => {
    /* No timers to clean up. */
  };
}
