import { h, fill, debounce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api, downloadFile } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { openMenu } from '../lib/menu.js';
import { confirmDialog } from '../lib/modal.js';
import { openTransactionDialog } from '../dialogs/transaction-dialog.js';
import {
  openBudgetDialog,
  openGoalDialog,
  openContributeDialog,
  openRecurringDialog,
  openCategoryDialog,
  openMethodDialog,
} from '../dialogs/finance-dialogs.js';
import { transactionRow, categoryIconName } from '../lib/rows.js';
import {
  emptyState,
  errorState,
  loadingBlock,
  card,
  statCard,
  progressBar,
  segmented,
  switchControl,
} from '../lib/ui.js';
import {
  money,
  monthLabel,
  shiftMonth,
  formatDate,
  formatDateLong,
  relativeTime,
  isoToday,
} from '../lib/format.js';
import { monthlyBars, donut, legend } from '../lib/charts.js';

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'transactions', label: 'Transactions' },
  { value: 'budgets', label: 'Budgets' },
  { value: 'goals', label: 'Goals' },
  { value: 'recurring', label: 'Recurring' },
  { value: 'categories', label: 'Categories' },
];

const MONTH_TABS = new Set(['overview', 'transactions', 'budgets']);

const FREQUENCY_LABELS = {
  daily: 'Daily',
  weekdays: 'Weekdays',
  weekly: 'Weekly',
  monthly: 'Monthly',
  yearly: 'Yearly',
};

function cleanTab(raw) {
  const value = String(raw || 'overview');
  return TABS.some((tab) => tab.value === value) ? value : 'overview';
}

function cleanMonth(raw, fallback) {
  return /^\d{4}-\d{2}$/.test(String(raw || '')) ? String(raw) : fallback;
}

function percentDelta(current, previous) {
  if (!previous) return null;
  return Math.round(((current - previous) / previous) * 100);
}

function minorToMajor(value) {
  return (Number(value) || 0) / 100;
}

export async function render(container, ctx) {
  const today = store.today || isoToday();
  const state = {
    tab: cleanTab(ctx.query.get('tab')),
    month: cleanMonth(ctx.query.get('month'), today.slice(0, 7)),
    summary: null,
    transactions: [],
    transactionTotal: 0,
    transactionTotals: null,
    budgets: [],
    goals: [],
    recurring: [],
    categories: [],
    methods: [],
    filters: {
      q: ctx.query.get('q') || '',
      kind: ctx.query.get('kind') || '',
      category: ctx.query.get('category') || '',
      method: ctx.query.get('method') || '',
    },
    loading: true,
    error: null,
  };

  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const subtitle = h('p', { class: 'view__sub' }, 'Loading your money picture…');
  const header = h(
    'div',
    { class: 'view__header' },
    h('div', { class: 'view__heading' }, h('h2', { class: 'view__title' }, 'Money'), subtitle),
    h(
      'div',
      { class: 'view__actions' },
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: () => openTransactionDialog({ defaults: { kind: 'income', occurred_on: today }, onSaved: afterChange }),
        },
        icon('trending-up'),
        'Add income'
      ),
      h(
        'button',
        {
          class: 'btn btn--primary',
          type: 'button',
          onclick: () => openTransactionDialog({ defaults: { kind: 'expense', occurred_on: today }, onSaved: afterChange }),
        },
        icon('plus'),
        'Add expense'
      )
    )
  );

  const tabs = segmented(TABS, state.tab, (value) => {
    state.tab = value;
    syncHash();
    applyTabChrome();
    load();
  }, { ariaLabel: 'Finance section', className: 'segmented--scroll' });

  const monthText = h('span', { class: 'calendar-title', style: { minWidth: '132px', textAlign: 'center' } }, monthLabel(state.month));
  const monthNav = h(
    'div',
    { class: 'row', style: { gap: '4px' } },
    h(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', onclick: () => moveMonth(-1) },
      icon('chevron-left')
    ),
    monthText,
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
          state.month = today.slice(0, 7);
          monthText.textContent = monthLabel(state.month);
          syncHash();
          load();
        },
      },
      'This month'
    )
  );

  const exportButton = h(
    'button',
    {
      class: 'btn btn--sm',
      type: 'button',
      title: 'Download the filtered transactions as CSV',
      onclick: () => exportCsv(),
    },
    icon('download'),
    'Export CSV'
  );

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    tabs,
    h('span', { class: 'spacer' }),
    monthNav,
    exportButton
  );

  const content = h('div', { class: 'stack' });
  view.append(header, toolbar, content);

  function applyTabChrome() {
    const showMonth = MONTH_TABS.has(state.tab);
    monthNav.hidden = !showMonth;
    exportButton.hidden = state.tab !== 'transactions';
  }

  function syncHash() {
    const params = {
      tab: state.tab !== 'overview' ? state.tab : '',
      month: MONTH_TABS.has(state.tab) && state.month !== today.slice(0, 7) ? state.month : '',
    };
    try {
      history.replaceState(null, '', ctx.hrefFor('finance', params));
    } catch {
      /* ignore */
    }
  }

  function makeParams() {
    return {
      month: state.month,
      q: state.filters.q,
      kind: state.filters.kind,
      category: state.filters.category,
      method: state.filters.method,
    };
  }

  function moveMonth(delta) {
    state.month = shiftMonth(state.month, delta);
    monthText.textContent = monthLabel(state.month);
    syncHash();
    load();
  }

  function openTransaction(tx) {
    openTransactionDialog({ transaction: tx, onSaved: afterChange, onDeleted: afterChange });
  }

  async function afterChange() {
    const result = await store.refresh();
    if (!result && !store.meta) {
      // Still reload local data even if meta failed; errors surface per request.
    }
    load();
  }

  async function exportCsv() {
    exportButton.disabled = true;
    try {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(makeParams())) {
        if (value) params.set(key, value);
      }
      await downloadFile(`/api/finance/export.csv?${params.toString()}`, `campusdesk-transactions-${today}.csv`);
      toast.success('CSV downloaded');
    } catch (err) {
      toastError(err);
    } finally {
      exportButton.disabled = false;
    }
  }

  function openTransactionMenu(tx, anchor) {
    openMenu(
      anchor,
      [
        { icon: 'pencil', label: 'Edit transaction', onClick: () => openTransaction(tx) },
        {
          icon: 'plus',
          label: 'Duplicate',
          onClick: () =>
            openTransactionDialog({
              defaults: {
                kind: tx.kind,
                amount: tx.amount,
                title: tx.title,
                category_id: tx.category_id,
                payment_method_id: tx.payment_method_id,
                occurred_on: today,
                note: tx.note,
                task_id: tx.task_id,
              },
              onSaved: afterChange,
            }),
        },
        { separator: true },
        { icon: 'trash', label: 'Delete', danger: true, onClick: () => removeTransaction(tx) },
      ],
      { align: 'end', label: `Actions for ${tx.title}` }
    );
  }

  async function removeTransaction(tx) {
    const ok = await confirmDialog({
      title: 'Delete this transaction?',
      message: `“${tx.title}” will be removed from totals, budgets and charts.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/transactions/${tx.id}`);
      toast.success('Transaction deleted');
      afterChange();
    } catch (err) {
      toastError(err);
    }
  }

  function updateSubtitle() {
    if (state.loading && !state.summary) {
      subtitle.textContent = 'Loading your money picture…';
      return;
    }
    if (state.tab === 'goals') {
      subtitle.textContent = `${state.goals.length} active ${state.goals.length === 1 ? 'goal' : 'goals'}`;
      return;
    }
    if (state.tab === 'recurring') {
      subtitle.textContent = `${state.recurring.length} ${state.recurring.length === 1 ? 'rule' : 'rules'} configured`;
      return;
    }
    if (state.tab === 'categories') {
      subtitle.textContent = 'The labels behind every total';
      return;
    }
    if (!state.summary) {
      subtitle.textContent = monthLabel(state.month);
      return;
    }
    const { totals } = state.summary;
    subtitle.textContent =
      state.tab === 'transactions'
        ? `${monthLabel(state.month)} · ${money(totals.expense)} out · ${money(totals.income)} in`
        : `${monthLabel(state.month)} · ${money(totals.expense)} spent · ${money(totals.net)} net`;
  }

  function paint() {
    updateSubtitle();
    if (state.loading && !state.summary && !state.transactions.length) {
      fill(content, loadingBlock({ rows: 3 }));
      return;
    }
    if (state.error) {
      fill(content, errorState({ title: 'Could not load your money view', text: state.error, onRetry: load }));
      return;
    }
    switch (state.tab) {
      case 'transactions':
        paintTransactions();
        break;
      case 'budgets':
        paintBudgets();
        break;
      case 'goals':
        paintGoals();
        break;
      case 'recurring':
        paintRecurring();
        break;
      case 'categories':
        paintCategories();
        break;
      default:
        paintOverview();
    }
  }

  /* ---------------------------------------------------------------- *
   * Overview
   * ---------------------------------------------------------------- */

  function paintOverview() {
    const summary = state.summary;
    if (!summary) {
      fill(content, loadingBlock({ rows: 3 }));
      return;
    }
    const { totals, previous } = summary;
    const expenseDelta = percentDelta(totals.expense, previous.expense);
    const incomeDelta = percentDelta(totals.income, previous.income);
    const stats = h(
      'div',
      { class: 'stat-grid' },
      statCard({
        label: 'Income',
        value: money(totals.income, { compact: true }),
        hint: incomeDelta === null ? 'Nothing recorded yet' : `${incomeDelta >= 0 ? '+' : ''}${incomeDelta}% vs previous period`,
        iconName: 'trending-up',
        tone: 'income',
        delta: incomeDelta,
      }),
      statCard({
        label: 'Spent',
        value: money(totals.expense, { compact: true }),
        hint: expenseDelta === null ? 'Nothing recorded yet' : `${expenseDelta >= 0 ? '+' : ''}${expenseDelta}% vs previous period`,
        iconName: 'wallet',
        tone: expenseDelta !== null && expenseDelta > 0 ? 'warning' : '',
        delta: expenseDelta,
      }),
      statCard({
        label: 'Net',
        value: money(totals.net, { compact: true }),
        hint: totals.net >= 0 ? 'Left after expenses' : 'Spending more than you earned',
        iconName: totals.net >= 0 ? 'trending-up' : 'trending-down',
        tone: totals.net < 0 ? 'danger' : 'accent',
      }),
      statCard({
        label: 'Savings rate',
        value: summary.savingsRate === null ? '—' : `${summary.savingsRate}%`,
        hint: summary.savingsRate === null ? 'Add income to see this' : `${totals.count} records in ${monthLabel(summary.from.slice(0, 7), { short: true })}`,
        iconName: 'target',
      })
    );

    const left = h('div', { class: 'dashboard-col' });
    const right = h('div', { class: 'dashboard-col dashboard-col--side' });

    const cash = card({
      title: 'Cash flow',
      subtitle: 'Income and spending over six months',
      body: h(
        'div',
        { class: 'stack', style: { gap: '8px' } },
        monthlyBars(summary.monthly),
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

    const recent = card({
      title: 'Recent money',
      subtitle: `${summary.totals.count} ${summary.totals.count === 1 ? 'record' : 'records'} in ${monthLabel(state.month, { short: true })}`,
      actions: h(
        'button',
        {
          class: 'card-link small',
          type: 'button',
          onclick: () => {
            state.tab = 'transactions';
            tabs.setValue('transactions');
            syncHash();
            applyTabChrome();
            load();
          },
        },
        'View all'
      ),
      flush: true,
      className: 'list-card',
    });
    if (state.transactions.length) {
      for (const tx of state.transactions) {
        recent.appendChild(
          transactionRow(tx, {
            onOpen: openTransaction,
            onMenu: openTransactionMenu,
            showDate: true,
          })
        );
      }
    } else {
      recent.appendChild(
        h(
          'div',
          { class: 'section-empty' },
          'No transactions this month. ',
          h(
            'button',
            {
              class: 'card-link',
              type: 'button',
              onclick: () => openTransactionDialog({ defaults: { kind: 'expense', occurred_on: today }, onSaved: afterChange }),
            },
            'Add the first one'
          )
        )
      );
    }
    left.appendChild(recent);

    if (summary.budgets.length) {
      const budgetsCard = card({
        title: 'Budget watch',
        subtitle: monthLabel(state.month, { short: true }),
        actions: h(
          'button',
          {
            class: 'card-link small',
            type: 'button',
            onclick: () => {
              state.tab = 'budgets';
              tabs.setValue('budgets');
              syncHash();
              applyTabChrome();
              load();
            },
          },
          'Manage'
        ),
        flush: true,
      });
      for (const budget of summary.budgets.slice(0, 5)) {
        budgetsCard.appendChild(budgetRow(budget));
      }
      left.appendChild(budgetsCard);
    }

    const categorySegments = summary.byCategory.map((row) => ({
      name: row.name,
      value: row.total,
      color: row.color,
      display: money(row.total),
    }));
    const spending = card({
      title: 'Where it went',
      subtitle: monthLabel(state.month),
      body:
        categorySegments.length > 0
          ? h(
              'div',
              { class: 'spend-breakdown' },
              donut(categorySegments, {
                centerValue: money(summary.totals.expense, { compact: true }),
                centerLabel: 'Spent',
              }),
              legend(categorySegments, { max: 6, total: summary.totals.expense })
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
                  onclick: () => openTransactionDialog({ defaults: { kind: 'expense', occurred_on: today }, onSaved: afterChange }),
                },
                'Add expense'
              ),
            }),
    });
    right.appendChild(spending);

    if (summary.byIncomeCategory.length) {
      const incomeCard = card({
        title: 'Income sources',
        subtitle: 'Where the money came from',
        body: h(
          'div',
          { class: 'stack', style: { gap: '9px' } },
          ...summary.byIncomeCategory.slice(0, 5).map((row) =>
            h(
              'div',
              { class: 'row', style: { gap: '8px', fontSize: '11.5px' } },
              h('span', { class: 'swatch', style: { background: row.color } }),
              h('span', { class: 'truncate', style: { flex: '1' } }, row.name),
              h('span', { class: 'tabular muted' }, money(row.total))
            )
          )
        ),
      });
      right.appendChild(incomeCard);
    }

    if (summary.byMethod.length) {
      const methodCard = card({
        title: 'Payment methods',
        subtitle: 'How expenses were paid',
        body: h(
          'div',
          { class: 'stack', style: { gap: '9px' } },
          ...summary.byMethod.slice(0, 5).map((row) =>
            h(
              'div',
              { class: 'row', style: { gap: '8px', fontSize: '11.5px' } },
              icon('credit-card', 'icon'),
              h('span', { class: 'truncate', style: { flex: '1' } }, row.name),
              h('span', { class: 'tabular muted' }, money(row.total))
            )
          )
        ),
      });
      right.appendChild(methodCard);
    }

    if (summary.goals.length) {
      const goalsCard = card({
        title: 'Savings goals',
        subtitle: 'Small amounts, consistently',
        actions: h(
          'button',
          {
            class: 'card-link small',
            type: 'button',
            onclick: () => {
              state.tab = 'goals';
              tabs.setValue('goals');
              syncHash();
              applyTabChrome();
              load();
            },
          },
          'Manage'
        ),
        body: h(
          'div',
          { class: 'stack', style: { gap: '14px' } },
          ...summary.goals.slice(0, 3).map((goal) =>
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

    fill(content, stats, h('div', { class: 'dashboard-grid' }, left, right));
  }

  function budgetRow(budget) {
    const over = budget.percent >= 100;
    return h(
      'div',
      { class: `budget-row ${over ? 'budget-row--over' : ''}` },
      h(
        'span',
        { class: 'budget-row__name' },
        h('span', { class: 'swatch', style: { background: budget.category_color || 'var(--accent)' } }),
        h('span', null, budget.category_name)
      ),
      h(
        'span',
        { class: 'budget-row__bar' },
        progressBar(budget.percent, {
          tone: over ? 'danger' : budget.percent >= 80 ? 'warning' : '',
        }),
        h(
          'span',
          { class: 'budget-row__values' },
          h('span', null, `${money(budget.spent)} spent`),
          h('span', null, over ? `Over by ${money(Math.abs(budget.remaining))}` : `${money(budget.remaining)} left`)
        )
      ),
      h('span', { class: 'budget-row__percent' }, `${budget.percent}%`)
    );
  }

  /* ---------------------------------------------------------------- *
   * Transactions
   * ---------------------------------------------------------------- */

  let transactionFilterBar = null;

  function paintTransactions() {
    const totals = state.transactionTotals;
    const info = h(
      'div',
      { class: 'row', style: { gap: '14px', flexWrap: 'wrap', padding: '2px 2px', fontSize: '12px' } },
      h('span', { class: 'muted' }, `${state.transactionTotal} ${state.transactionTotal === 1 ? 'record' : 'records'}`),
      totals
        ? h(
            'span',
            { class: 'row', style: { gap: '12px' } },
            h('span', { class: 'money money--income' }, `+${money(minorToMajor(totals.income))}`),
            h('span', { class: 'money money--expense' }, `−${money(minorToMajor(totals.expense))}`),
            h('span', { class: 'muted' }, `Net ${money(minorToMajor(totals.net))}`)
          )
        : null
    );

    const listCard = card({ flush: true, className: 'list-card' });
    if (!state.transactions.length) {
      listCard.appendChild(
        emptyState({
          icon: 'receipt',
          title: state.filters.q || state.filters.kind || state.filters.category || state.filters.method ? 'No matching transactions' : 'No transactions this month',
          text:
            state.filters.q || state.filters.kind || state.filters.category || state.filters.method
              ? 'Try a different search, or clear the filters.'
              : 'Record what you spend and earn to see honest totals here.',
          actions: h(
            'button',
            {
              class: 'btn btn--primary',
              type: 'button',
              onclick: () => openTransactionDialog({ defaults: { kind: 'expense', occurred_on: today }, onSaved: afterChange }),
            },
            icon('plus'),
            'Add expense'
          ),
        })
      );
    } else {
      let currentDate = null;
      let dayItems = [];
      const flushDay = () => {
        if (!dayItems.length) return;
        let dayExpense = 0;
        let dayIncome = 0;
        for (const tx of dayItems) {
          if (tx.kind === 'income') dayIncome += tx.amount;
          else dayExpense += tx.amount;
        }
        listCard.appendChild(
          h(
            'div',
            { class: 'tx-day' },
            h('span', null, formatDateLong(currentDate)),
            h(
              'span',
              { class: 'tx-day__total' },
              dayIncome ? `+${money(dayIncome)} ` : '',
              dayExpense ? `−${money(dayExpense)}` : ''
            )
          )
        );
        for (const tx of dayItems) {
          listCard.appendChild(
            transactionRow(tx, { onOpen: openTransaction, onMenu: openTransactionMenu })
          );
        }
        dayItems = [];
      };
      for (const tx of state.transactions) {
        if (currentDate && tx.occurred_on !== currentDate) flushDay();
        currentDate = tx.occurred_on;
        dayItems.push(tx);
      }
      flushDay();
    }

    transactionFilterBar = buildTransactionFilters();
    fill(content, transactionFilterBar, info, listCard);
  }

  function buildTransactionFilters() {
    const searchInput = h('input', {
      class: 'input',
      type: 'search',
      placeholder: 'Search title, note or category…',
      'aria-label': 'Search transactions',
      value: state.filters.q,
      autocomplete: 'off',
    });
    const kindSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Filter by type' },
      h('option', { value: '' }, 'All types'),
      h('option', { value: 'expense', selected: state.filters.kind === 'expense' }, 'Expenses'),
      h('option', { value: 'income', selected: state.filters.kind === 'income' }, 'Income')
    );
    const categories = (store.financeMeta.categories || []).filter((category) => !category.archived);
    const categorySelect = h(
      'select',
      { class: 'select', 'aria-label': 'Filter by category' },
      h('option', { value: '' }, 'All categories'),
      ...categories.map((category) =>
        h('option', { value: category.id, selected: Number(state.filters.category) === Number(category.id) }, category.parent_id ? `— ${category.name}` : category.name)
      )
    );
    const methodSelect = h(
      'select',
      { class: 'select', 'aria-label': 'Filter by payment method' },
      h('option', { value: '' }, 'All methods'),
      ...(store.financeMeta.methods || []).map((method) =>
        h('option', { value: method.id, selected: Number(state.filters.method) === Number(method.id) }, method.name)
      )
    );
    const clearButton = h(
      'button',
      {
        class: 'btn btn--ghost btn--sm',
        type: 'button',
        hidden: !(state.filters.q || state.filters.kind || state.filters.category || state.filters.method),
        onclick: () => {
          state.filters = { q: '', kind: '', category: '', method: '' };
          load();
        },
      },
      icon('x'),
      'Clear'
    );

    const runSearch = debounce(() => {
      state.filters.q = searchInput.value.trim();
      load();
    }, 240);

    searchInput.addEventListener('input', runSearch);
    searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        searchInput.value = '';
        runSearch.cancel();
        state.filters.q = '';
        load();
      }
    });
    kindSelect.addEventListener('change', () => {
      state.filters.kind = kindSelect.value;
      load();
    });
    categorySelect.addEventListener('change', () => {
      state.filters.category = categorySelect.value;
      load();
    });
    methodSelect.addEventListener('change', () => {
      state.filters.method = methodSelect.value;
      load();
    });

    return h(
      'div',
      { class: 'filter-bar' },
      h('div', { class: 'input-icon' }, icon('search'), searchInput),
      kindSelect,
      categorySelect,
      methodSelect,
      clearButton
    );
  }

  /* ---------------------------------------------------------------- *
   * Budgets
   * ---------------------------------------------------------------- */

  function paintBudgets() {
    const budgets = state.budgets;
    const summary = state.summary;
    const categoryBudgets = budgets.filter((budget) => budget.category_id !== null);
    const overallBudget = budgets.find((budget) => budget.category_id === null);
    const limitTotal = categoryBudgets.length
      ? categoryBudgets.reduce((sum, budget) => sum + budget.limit, 0)
      : overallBudget
        ? overallBudget.limit
        : 0;
    const spent = summary ? summary.totals.expense : 0;
    const percent = limitTotal > 0 ? Math.round((spent / limitTotal) * 100) : 0;

    const overviewCard = h(
      'div',
      { class: `budget-overall ${percent >= 100 ? 'budget-row--over' : ''}` },
      h(
        'div',
        { class: 'budget-overall__top' },
        h(
          'div',
          { class: 'stack', style: { gap: '3px' } },
          h('span', { class: 'small muted', style: { textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: '650' } }, 'Month budget'),
          h('strong', { class: 'amount-lg' }, limitTotal ? `${money(spent)} of ${money(limitTotal)}` : `${money(spent)} spent`)
        ),
        h(
          'div',
          { class: 'row', style: { gap: '8px' } },
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              onclick: () => openBudgetDialog({ month: state.month, onSaved: afterChange }),
            },
            icon('plus'),
            'Add budget'
          )
        )
      ),
      limitTotal ? progressBar(percent, { tone: percent >= 100 ? 'danger' : percent >= 80 ? 'warning' : '', large: true }) : null,
      h(
        'div',
        { class: 'row', style: { justifyContent: 'space-between', color: 'var(--muted)', fontSize: '11.5px' } },
        h('span', null, limitTotal ? `${percent}% used` : 'Set a limit to track this month'),
        h(
          'span',
          null,
          limitTotal
            ? percent >= 100
              ? `Over by ${money(Math.max(0, spent - limitTotal))}`
              : `${money(Math.max(0, limitTotal - spent))} left`
            : monthLabel(state.month)
        )
      )
    );

    const listCard = card({
      title: 'Category budgets',
      subtitle: budgets.length ? 'Tap a row to adjust it' : 'No budgets for this month yet',
      flush: true,
    });

    if (!budgets.length) {
      listCard.appendChild(
        emptyState({
          icon: 'target',
          title: 'Plan the month',
          text: 'Set a limit for all expenses or a single category. CampusDesk will warn you before the month gets away.',
          actions: h(
            'button',
            {
              class: 'btn btn--primary',
              type: 'button',
              onclick: () => openBudgetDialog({ month: state.month, onSaved: afterChange }),
            },
            icon('plus'),
            'Set a budget'
          ),
        })
      );
    } else {
      for (const budget of budgets) {
        const row = budgetRow(budget);
        row.style.cursor = 'pointer';
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        row.setAttribute('aria-label', `Edit budget for ${budget.category_name}`);
        const open = () => openBudgetDialog({ month: budget.month, budget, onSaved: afterChange, onDeleted: afterChange });
        row.addEventListener('click', open);
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            open();
          }
        });
        listCard.appendChild(row);
      }
    }

    fill(content, overviewCard, listCard);
  }

  /* ---------------------------------------------------------------- *
   * Goals
   * ---------------------------------------------------------------- */

  function paintGoals() {
    const addButton = h(
      'button',
      {
        class: 'btn btn--primary',
        type: 'button',
        onclick: () => openGoalDialog({ onSaved: afterChange }),
      },
      icon('plus'),
      'New goal'
    );

    if (!state.goals.length) {
      fill(
        content,
        emptyState({
          icon: 'target',
          title: 'Name what you are saving for',
          text: 'A laptop, a trip home, an emergency buffer. A goal makes the small transfers feel worth it.',
          actions: addButton,
        })
      );
      return;
    }

    const grid = h('div', { class: 'goal-grid' });
    for (const goal of state.goals) {
      const done = goal.percent >= 100;
      const cardEl = h(
        'article',
        { class: 'goal-card' },
        h(
          'div',
          { class: 'goal-card__top' },
          h(
            'div',
            { class: 'stack', style: { gap: '2px', minWidth: '0' } },
            h('span', { class: 'goal-card__name' }, goal.name),
            h(
              'span',
              { class: 'goal-card__meta' },
              goal.due_date ? `Target ${formatDate(goal.due_date)}` : 'No target date',
              done ? ' · funded' : ''
            )
          ),
          h(
            'button',
            {
              class: 'icon-btn icon-btn--ghost',
              type: 'button',
              'aria-label': `Actions for ${goal.name}`,
              onclick: (event) => {
                const anchor = event.currentTarget;
                openMenu(
                  anchor,
                  [
                    { icon: 'pencil', label: 'Edit goal', onClick: () => openGoalDialog({ goal, onSaved: afterChange, onDeleted: afterChange }) },
                    { icon: 'plus', label: 'Add savings', onClick: () => openContributeDialog({ goal, onSaved: afterChange }) },
                    { separator: true },
                    {
                      icon: 'trash',
                      label: 'Delete goal',
                      danger: true,
                      onClick: async () => {
                        const ok = await confirmDialog({
                          title: 'Delete this goal?',
                          message: `“${goal.name}” will be removed. Your transactions are untouched.`,
                          confirmLabel: 'Delete goal',
                          danger: true,
                        });
                        if (!ok) return;
                        try {
                          await api.delete(`/api/goals/${goal.id}`);
                          toast.success('Goal deleted');
                          afterChange();
                        } catch (err) {
                          toastError(err);
                        }
                      },
                    },
                  ],
                  { align: 'end', label: `Actions for ${goal.name}` }
                );
              },
            },
            icon('more-horizontal', 'icon icon--sm')
          )
        ),
        h(
          'div',
          { class: 'goal-card__numbers' },
          h('span', { class: 'goal-card__saved', style: { color: goal.color } }, money(goal.saved)),
          h('span', { class: 'goal-card__target' }, `of ${money(goal.target)}`)
        ),
        progressBar(goal.percent, { tone: done ? 'success' : '', large: true }),
        h(
          'div',
          { class: 'row', style: { justifyContent: 'space-between' } },
          h('span', { class: 'goal-card__meta' }, done ? 'Goal reached' : `${goal.percent}% · ${money(Math.max(0, goal.target - goal.saved))} to go`),
          h('span', { class: 'goal-card__meta' }, relativeTime(goal.updated_at))
        ),
        h(
          'div',
          { class: 'goal-card__foot' },
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              onclick: () => openContributeDialog({ goal, onSaved: afterChange }),
            },
            icon('plus'),
            'Add savings'
          ),
          h(
            'button',
            {
              class: 'btn btn--sm btn--ghost',
              type: 'button',
              onclick: () => openGoalDialog({ goal, onSaved: afterChange, onDeleted: afterChange }),
            },
            'Edit'
          )
        )
      );
      grid.appendChild(cardEl);
    }

    fill(content, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, addButton), grid);
  }

  /* ---------------------------------------------------------------- *
   * Recurring
   * ---------------------------------------------------------------- */

  function paintRecurring() {
    const listCard = card({
      title: 'Recurring transactions',
      subtitle: 'Posted automatically when due',
      actions: h(
        'button',
        {
          class: 'btn btn--sm btn--primary',
          type: 'button',
          onclick: () => openRecurringDialog({ onSaved: afterChange }),
        },
        icon('plus'),
        'New rule'
      ),
      flush: true,
    });

    if (!state.recurring.length) {
      listCard.appendChild(
        emptyState({
          icon: 'repeat',
          title: 'Let the regular things run themselves',
          text: 'Rent, subscriptions and allowance can post on schedule. You can edit or pause them any time.',
          actions: h(
            'button',
            {
              class: 'btn btn--primary',
              type: 'button',
              onclick: () => openRecurringDialog({ onSaved: afterChange }),
            },
            icon('plus'),
            'Create a rule'
          ),
        })
      );
      fill(content, listCard);
      return;
    }

    for (const rule of state.recurring) {
      const income = rule.kind === 'income';
      const row = h(
        'div',
        { class: `rec-row ${rule.active ? '' : 'is-paused'}` },
        h(
          'span',
          { class: 'tx-icon', style: { background: `${rule.category_color}1f`, color: rule.category_color } },
          icon(income ? 'trending-up' : categoryIconName(rule.category_name), 'icon')
        ),
        h(
          'span',
          { class: 'tx-main' },
          h('span', { class: 'rec-row__title' }, rule.title),
          h(
            'span',
            { class: 'rec-row__meta' },
            h('span', { class: 'chip chip--sm chip--outline' }, FREQUENCY_LABELS[rule.frequency] || rule.frequency),
            h('span', null, `Next ${formatDate(rule.next_run, { withWeekday: false })}`),
            rule.category_name ? h('span', null, `· ${rule.category_name}`) : null,
            rule.last_run ? h('span', null, `· last ${formatDate(rule.last_run, { withWeekday: false })}`) : null
          )
        ),
        h(
          'span',
          { class: `tx-amount ${income ? 'tx-amount--income' : ''}` },
          `${income ? '+' : '−'}${money(rule.amount)}`
        ),
        h(
          'span',
          { class: 'row', style: { gap: '6px' } },
          switchControl(
            rule.active,
            async (next) => {
              try {
                await api.put(`/api/recurring/${rule.id}`, { active: next });
                toast.success(next ? 'Rule resumed' : 'Rule paused');
                afterChange();
              } catch (err) {
                toastError(err);
                load();
              }
            },
            { label: `Toggle ${rule.title}` }
          ),
          h(
            'button',
            {
              class: 'icon-btn icon-btn--ghost',
              type: 'button',
              'aria-label': `Actions for ${rule.title}`,
              onclick: (event) => {
                const anchor = event.currentTarget;
                openMenu(
                  anchor,
                  [
                    { icon: 'pencil', label: 'Edit rule', onClick: () => openRecurringDialog({ rule, onSaved: afterChange, onDeleted: afterChange }) },
                    {
                      icon: 'play',
                      label: 'Post now',
                      onClick: async () => {
                        try {
                          await api.post(`/api/recurring/${rule.id}/run`);
                          toast.success('Transaction posted');
                          afterChange();
                        } catch (err) {
                          toastError(err);
                        }
                      },
                    },
                    { separator: true },
                    {
                      icon: 'trash',
                      label: 'Delete rule',
                      danger: true,
                      onClick: async () => {
                        const ok = await confirmDialog({
                          title: 'Delete this rule?',
                          message: `“${rule.title}” will stop posting. Past transactions stay.`,
                          confirmLabel: 'Delete rule',
                          danger: true,
                        });
                        if (!ok) return;
                        try {
                          await api.delete(`/api/recurring/${rule.id}`);
                          toast.success('Rule deleted');
                          afterChange();
                        } catch (err) {
                          toastError(err);
                        }
                      },
                    },
                  ],
                  { align: 'end', label: `Actions for ${rule.title}` }
                );
              },
            },
            icon('more-horizontal', 'icon icon--sm')
          )
        )
      );
      listCard.appendChild(row);
    }

    fill(content, listCard);
  }

  /* ---------------------------------------------------------------- *
   * Categories and payment methods
   * ---------------------------------------------------------------- */

  function paintCategories() {
    const groups = [
      { kind: 'expense', title: 'Expense categories' },
      { kind: 'income', title: 'Income categories' },
    ];

    const cards = groups.map((group) => {
      const items = state.categories.filter((category) => category.kind === group.kind);
      const parents = items.filter((category) => !category.parent_id);
      const categoryCard = card({
        title: group.title,
        subtitle: `${items.filter((item) => !item.archived).length} active`,
        actions: h(
          'button',
          {
            class: 'btn btn--sm',
            type: 'button',
            onclick: () => openCategoryDialog({ kind: group.kind, onSaved: afterChange }),
          },
          icon('plus'),
          'Add'
        ),
        flush: true,
      });
      const body = h('div', { style: { padding: '8px 10px' } });
      if (!parents.length) {
        body.appendChild(h('p', { class: 'section-empty' }, 'No categories yet.'));
      }
      for (const parent of parents) {
        body.appendChild(categoryRow(parent));
        for (const child of items.filter((category) => category.parent_id === parent.id)) {
          body.appendChild(categoryRow(child, true));
        }
      }
      categoryCard.appendChild(body);
      return categoryCard;
    });

    const methodCard = card({
      title: 'Payment methods',
      subtitle: 'Cash, cards and wallets',
      actions: h(
        'button',
        {
          class: 'btn btn--sm',
          type: 'button',
          onclick: () => openMethodDialog({ onSaved: afterChange }),
        },
        icon('plus'),
        'Add'
      ),
      flush: true,
    });
    const methodBody = h('div', { style: { padding: '8px 10px' } });
    if (!state.methods.length) methodBody.appendChild(h('p', { class: 'section-empty' }, 'No payment methods yet.'));
    for (const method of state.methods) {
      methodBody.appendChild(
        h(
          'div',
          { class: 'category-row', style: method.archived ? { opacity: '0.55' } : null },
          icon('credit-card', 'icon'),
          h(
            'span',
            { class: 'category-row__name' },
            method.name,
            method.archived ? h('span', { class: 'chip chip--sm chip--outline', style: { marginLeft: '6px' } }, 'Archived') : null
          ),
          h('span', { class: 'category-row__usage' }, `${method.usage} used`),
          h(
            'button',
            {
              class: 'icon-btn icon-btn--ghost',
              type: 'button',
              'aria-label': `Edit ${method.name}`,
              onclick: () => openMethodDialog({ method, onSaved: afterChange, onDeleted: afterChange }),
            },
            icon('pencil', 'icon icon--sm')
          )
        )
      );
    }
    methodCard.appendChild(methodBody);

    fill(
      content,
      h(
        'div',
        { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px', alignItems: 'start' } },
        ...cards,
        methodCard
      )
    );
  }

  function categoryRow(category, child = false) {
    return h(
      'div',
      { class: 'category-row', style: { ...(child ? { paddingLeft: '26px' } : {}), ...(category.archived ? { opacity: '0.55' } : {}) } },
      h('span', { class: 'swatch', style: { background: category.color } }),
      h(
        'span',
        { class: 'category-row__name' },
        category.name,
        category.archived ? h('span', { class: 'chip chip--sm chip--outline', style: { marginLeft: '6px' } }, 'Archived') : null
      ),
      h('span', { class: 'category-row__usage' }, `${category.usage} used`),
      h(
        'button',
        {
          class: 'icon-btn icon-btn--ghost',
          type: 'button',
          'aria-label': `Actions for ${category.name}`,
          onclick: (event) => {
            const anchor = event.currentTarget;
            openMenu(
              anchor,
              [
                { icon: 'pencil', label: 'Edit category', onClick: () => openCategoryDialog({ category, onSaved: afterChange, onDeleted: afterChange }) },
                !category.parent_id
                  ? {
                      icon: 'plus',
                      label: 'Add subcategory',
                      onClick: () => openCategoryDialog({ kind: category.kind, parentId: category.id, onSaved: afterChange }),
                    }
                  : null,
                {
                  icon: category.archived ? 'rotate-ccw' : 'archive',
                  label: category.archived ? 'Restore category' : 'Archive category',
                  onClick: async () => {
                    try {
                      await api.put(`/api/finance/categories/${category.id}`, {
                        name: category.name,
                        kind: category.kind,
                        parent_id: category.parent_id,
                        color: category.color,
                        icon: category.icon,
                        archived: !category.archived,
                      });
                      toast.success(category.archived ? 'Category restored' : 'Category archived');
                      afterChange();
                    } catch (err) {
                      toastError(err);
                    }
                  },
                },
                { separator: true },
                {
                  icon: 'trash',
                  label: 'Delete category',
                  danger: true,
                  onClick: () => openCategoryDialog({ category, onSaved: afterChange, onDeleted: afterChange }),
                },
              ],
              { align: 'end', label: `Actions for ${category.name}` }
            );
          },
        },
        icon('more-horizontal', 'icon icon--sm')
      )
    );
  }

  /* ---------------------------------------------------------------- *
   * Loading
   * ---------------------------------------------------------------- */

  async function load() {
    state.loading = true;
    state.error = null;
    paint();
    try {
      const jobs = [api.summary({ month: state.month })];
      if (state.tab === 'transactions') {
        jobs.push(api.transactions({ ...makeParams(), limit: 400 }));
      } else if (state.tab === 'overview') {
        jobs.push(api.transactions({ month: state.month, limit: 6 }));
      } else {
        jobs.push(Promise.resolve(null));
      }
      if (state.tab === 'budgets') jobs.push(api.budget(state.month));
      else jobs.push(Promise.resolve(null));
      if (state.tab === 'goals') jobs.push(api.goals());
      else jobs.push(Promise.resolve(null));
      if (state.tab === 'recurring') jobs.push(api.recurring());
      else jobs.push(Promise.resolve(null));
      if (state.tab === 'categories') {
        jobs.push(api.get('/api/finance/categories'), api.get('/api/finance/methods'));
      } else {
        jobs.push(Promise.resolve(null), Promise.resolve(null));
      }

      const [summary, transactions, budgets, goals, recurring, categories, methods] = await Promise.all(jobs);

      state.summary = summary || null;
      state.transactions = (transactions && transactions.items) || [];
      state.transactionTotal = (transactions && Number(transactions.total)) || state.transactions.length;
      state.transactionTotals = (transactions && transactions.totals) || null;
      state.budgets = budgets ? budgets.items : (summary && summary.budgets) || [];
      state.goals = goals ? goals.items : (summary && summary.goals) || [];
      state.recurring = recurring ? recurring.items || [] : [];
      if (categories) state.categories = categories.items || [];
      else state.categories = (store.financeMeta.categories || []).slice();
      if (methods) state.methods = methods.items || [];
      else state.methods = (store.financeMeta.methods || []).slice();
    } catch (err) {
      state.error = err.message || 'Please try again.';
    } finally {
      state.loading = false;
      paint();
    }
  }

  applyTabChrome();
  await load();

  // Deep link from the search palette: open one transaction, then drop the id.
  const txId = Number(ctx.query.get('tx'));
  if (txId) {
    try {
      const tx = await api.get(`/api/transactions/${txId}`);
      openTransaction(tx);
    } catch (err) {
      toastError(err, 'That transaction could not be found.');
    }
    try {
      history.replaceState(
        null,
        '',
        ctx.hrefFor('finance', { tab: state.tab !== 'overview' ? state.tab : '', month: state.month !== today.slice(0, 7) ? state.month : '' })
      );
    } catch {
      /* ignore */
    }
  }

  return () => {
    if (transactionFilterBar) {
      // The debounced search lives on the input; removing the view drops it.
      transactionFilterBar = null;
    }
  };
}
