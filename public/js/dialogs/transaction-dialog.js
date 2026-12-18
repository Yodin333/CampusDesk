import { h, fill, uid } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { openModal, confirmDialog } from '../lib/modal.js';
import { toast, toastError } from '../lib/toast.js';
import { store } from '../lib/store.js';
import { money , isoToday } from '../lib/format.js';
import { field, formRow } from '../lib/ui.js';

/**
 * Create or edit a transaction. Amount is entered as major units and the
 * server stores integer minor units, so no floating point drift is possible.
 */
export async function openTransactionDialog({ transaction = null, defaults = {}, onSaved, onDeleted } = {}) {
  const isNew = !transaction;
  const data = transaction || {
    kind: defaults.kind || 'expense',
    amount: '',
    title: '',
    category_id: null,
    payment_method_id: null,
    occurred_on: defaults.occurred_on || isoToday(),
    note: '',
    task_id: defaults.task_id || null,
  };

  let tasks = [];
  try {
    const result = await api.tasks({ status: 'open', limit: 300, sort: 'due' });
    tasks = result.items;
    if (data.task_id && !tasks.some((task) => task.id === data.task_id) && data.task_title) {
      tasks.unshift({ id: data.task_id, title: data.task_title });
    }
  } catch {
    tasks = [];
  }

  let kind = data.kind || 'expense';
  const categories = store.financeMeta.categories || [];
  const methods = (store.financeMeta.methods || []).filter((method) => !method.archived);
  const settings = store.settings;

  const amountInput = h('input', {
    class: 'input input--lg tabular',
    type: 'text',
    inputmode: 'decimal',
    autocomplete: 'off',
    placeholder: '0.00',
    value: data.amount !== undefined && data.amount !== null ? String(data.amount) : '',
    'aria-label': 'Amount',
    style: { paddingLeft: '46px', fontSize: '19px', fontWeight: '650' },
  });
  const amountPrefix = h(
    'span',
    {
      style: {
        position: 'absolute',
        left: '13px',
        top: '50%',
        transform: 'translateY(-50%)',
        color: 'var(--faint)',
        fontSize: '14px',
        fontWeight: '600',
        pointerEvents: 'none',
      },
    },
    settings.currency_symbol || 'Rs'
  );
  const amountWrap = h('div', { style: { position: 'relative', display: 'flex', alignItems: 'center' } }, amountPrefix, amountInput);

  const kindControl = h('div', { class: 'segmented segmented--wide', role: 'tablist', 'aria-label': 'Transaction type' });
  function renderKind() {
    fill(
      kindControl,
      ...['expense', 'income'].map((value) =>
        h(
          'button',
          {
            class: 'segmented__btn',
            type: 'button',
            role: 'tab',
            'aria-selected': kind === value ? 'true' : 'false',
            onclick: () => {
              if (kind === value) return;
              kind = value;
              renderKind();
              renderCategories();
              updateHint();
            },
          },
          icon(value === 'income' ? 'trending-up' : 'trending-down', 'icon'),
          h('span', null, value === 'income' ? 'Income' : 'Expense')
        )
      )
    );
  }

  const categorySelect = h('select', { class: 'select', 'aria-label': 'Category' });
  function renderCategories() {
    const list = categories
      .filter((category) => category.kind === kind)
      .sort((a, b) => {
        if (!a.parent_id && b.parent_id) return -1;
        if (a.parent_id && !b.parent_id) return 1;
        return a.name.localeCompare(b.name);
      });
    const parents = list.filter((c) => !c.parent_id && !c.archived);
    const options = [h('option', { value: '' }, 'Uncategorised')];
    for (const parent of parents) {
      options.push(h('option', { value: parent.id }, parent.name));
      for (const child of list.filter((c) => c.parent_id === parent.id && !c.archived)) {
        options.push(h('option', { value: child.id }, `   ${parent.name} › ${child.name}`));
      }
    }
    // Keep an archived category selectable when editing old data.
    if (data.category_id && !options.some((option) => Number(option.value) === data.category_id)) {
      const archived = categories.find((c) => c.id === data.category_id);
      if (archived) options.push(h('option', { value: archived.id }, `${archived.name} (archived)`));
    }
    fill(categorySelect, ...options);
    categorySelect.value = data.category_id ? String(data.category_id) : '';
    if (!categorySelect.value) {
      const fallback = list.find((c) => !c.archived && ((kind === 'income' && c.name === 'Other income') || (kind === 'expense' && c.name === 'Other')));
      if (fallback) categorySelect.value = String(fallback.id);
    }
  }

  const methodSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Payment method' },
    h('option', { value: '' }, 'No method'),
    ...methods.map((method) =>
      h('option', { value: method.id, selected: Number(method.id) === Number(data.payment_method_id) }, method.name)
    )
  );
  if (data.payment_method_id) methodSelect.value = String(data.payment_method_id);

  const titleInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '200',
    placeholder: kind === 'income' ? 'e.g. Monthly allowance' : 'e.g. Lunch at the canteen',
    value: data.title || '',
    required: true,
  });
  const dateInput = h('input', { class: 'input', type: 'date', value: data.occurred_on || isoToday(), required: true });
  const noteInput = h('textarea', {
    class: 'textarea',
    rows: '2',
    maxlength: '1000',
    placeholder: 'Optional note — what was this for?',
  });
  noteInput.value = data.note || '';

  const taskSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Linked task' },
    h('option', { value: '' }, 'Not linked to a task'),
    ...tasks.map((task) =>
      h('option', { value: task.id, selected: Number(task.id) === Number(data.task_id) }, task.title)
    )
  );
  if (data.task_id) taskSelect.value = String(data.task_id);

  const hint = h('p', { class: 'field__hint' });
  function updateHint() {
    hint.textContent =
      kind === 'income'
        ? 'Money coming in, like an allowance, salary or freelance payment.'
        : 'Money going out. Add a category so budgets and charts stay accurate.';
  }
  renderKind();
  renderCategories();
  updateHint();

  const form = h(
    'form',
    {
      class: 'stack',
      id: 'transaction-form',
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Type'), kindControl, hint),
    field(
      `Amount (${settings.currency_code || 'NPR'})`,
      amountWrap,
      { hint: 'Up to two decimal places, e.g. 180.50' }
    ),
    field('Title', titleInput),
    formRow(
      field('Date', dateInput),
      field('Category', categorySelect)
    ),
    formRow(
      field('Payment method', methodSelect),
      field('Linked task', taskSelect, { hint: 'Optional — useful when a task involves spending.' })
    ),
    field('Note', noteInput)
  );

  const deleteButton = !isNew
    ? h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Delete this transaction?',
              message: 'It will be removed from your totals, budgets and charts.',
              confirmLabel: 'Delete',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/transactions/${transaction.id}`);
              toast.success('Transaction deleted');
              modal.close();
              store.refresh();
              if (onDeleted) onDeleted(transaction.id);
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Delete'
      )
    : null;

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: 'transaction-form' },
    icon('check'),
    isNew ? 'Add transaction' : 'Save changes'
  );

  const modal = openModal({
    title: isNew ? (kind === 'income' ? 'Add income' : 'Add expense') : 'Edit transaction',
    subtitle: isNew ? 'Small records make honest totals.' : 'Update the details below.',
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'md',
    initialFocus: amountInput,
  });

  amountInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!titleInput.value.trim()) {
        titleInput.focus();
        return;
      }
      save();
    }
  });

  async function save() {
    const rawAmount = amountInput.value.replace(/,/g, '').trim();
    if (!rawAmount || Number(rawAmount) <= 0) {
      amountInput.focus();
      toast.error('Enter an amount greater than zero.');
      return;
    }
    if (!titleInput.value.trim()) {
      titleInput.focus();
      toast.error('Give this transaction a short title.');
      return;
    }
    const payload = {
      kind,
      amount: rawAmount,
      title: titleInput.value.trim(),
      category_id: categorySelect.value ? Number(categorySelect.value) : null,
      payment_method_id: methodSelect.value ? Number(methodSelect.value) : null,
      occurred_on: dateInput.value || isoToday(),
      note: noteInput.value,
      task_id: taskSelect.value ? Number(taskSelect.value) : null,
    };
    modal.setBusy(true);
    try {
      let saved;
      if (isNew) saved = await api.post('/api/transactions', { ...payload, client_id: uid('txn') });
      else saved = await api.put(`/api/transactions/${transaction.id}`, payload);
      toast.success(isNew ? `${kind === 'income' ? 'Income' : 'Expense'} added` : 'Transaction saved');
      modal.close();
      store.refresh();
      if (onSaved) onSaved(saved);
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }

  return modal;
}
