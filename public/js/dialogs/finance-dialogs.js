import { h, uid } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { openModal, confirmDialog } from '../lib/modal.js';
import { toast, toastError } from '../lib/toast.js';
import { store } from '../lib/store.js';
import { money, monthLabel, isoToday } from '../lib/format.js';
import { field, formRow } from '../lib/ui.js';

/**
 * Finance dialogs. Amounts are entered as major units and sent as `amount`,
 * `limit`, `target` or `saved`; the server converts them to integer minor
 * units so totals never drift.
 */

const FREQUENCIES = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Every weekday' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'yearly', label: 'Every year' },
];

const GOAL_COLORS = ['#0f5c4e', '#5d8ed6', '#8a76c9', '#cf6a8a', '#d9a03f', '#4f9f76', '#7b8794'];

function activeCategories(kind) {
  return (store.financeMeta.categories || [])
    .filter((category) => category.kind === kind && !category.archived)
    .sort((a, b) => {
      if (a.parent_id && !b.parent_id) return 1;
      if (!a.parent_id && b.parent_id) return -1;
      return a.name.localeCompare(b.name);
    });
}

function categoryOptions(kind, selected) {
  const categories = activeCategories(kind);
  const parents = categories.filter((category) => !category.parent_id);
  const options = [];
  for (const parent of parents) {
    options.push(
      h(
        'option',
        { value: parent.id, selected: Number(selected) === Number(parent.id) },
        parent.name
      )
    );
    for (const child of categories.filter((category) => category.parent_id === parent.id)) {
      options.push(
        h(
          'option',
          { value: child.id, selected: Number(selected) === Number(child.id) },
          `— ${child.name}`
        )
      );
    }
  }
  return options;
}

function methodOptions(selected) {
  return (store.financeMeta.methods || [])
    .filter((method) => !method.archived)
    .map((method) =>
      h('option', { value: method.id, selected: Number(selected) === Number(method.id) }, method.name)
    );
}

function numeric(value) {
  return value === null || value === undefined ? '' : String(value);
}

function amountValueInput({ value = '', placeholder = '0.00', id }) {
  return h('input', {
    class: 'input',
    type: 'number',
    inputmode: 'decimal',
    step: '0.01',
    min: '0',
    id,
    value: numeric(value),
    placeholder,
  });
}

function colorInput(value, id) {
  return h('input', {
    class: 'input',
    type: 'color',
    id,
    value: value || '#0f5c4e',
    style: { width: '52px', padding: '3px', height: '36px', cursor: 'pointer' },
  });
}

function errorLine() {
  return h('p', { class: 'field__error', hidden: true });
}

/* ------------------------------------------------------------------ *
 * Budgets
 * ------------------------------------------------------------------ */

export function openBudgetDialog({ month, budget = null, onSaved, onDeleted } = {}) {
  const isNew = !budget;
  const formId = uid('budget-form');
  const targetMonth = budget ? budget.month : month || isoToday().slice(0, 7);

  const categorySelect = h(
    'select',
    { class: 'select', id: `${formId}-category` },
    h('option', { value: '' }, 'All expenses'),
    ...categoryOptions('expense', budget ? budget.category_id : null)
  );
  if (!budget) categorySelect.value = '';

  const limitInput = amountValueInput({
    value: budget ? budget.limit : '',
    placeholder: '5000',
    id: `${formId}-limit`,
  });

  const error = errorLine();
  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    field('Category', categorySelect, {
      hint: 'Leave as “All expenses” to cap your whole month, or pick one category.',
    }),
    field(`Monthly limit (${store.settings.currency_code || 'NPR'})`, limitInput, {
      hint: `Applies to ${monthLabel(targetMonth)}.`,
    }),
    error
  );

  const deleteButton = isNew
    ? null
    : h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Remove this budget?',
              message: `The ${budget.category_name} budget for ${monthLabel(budget.month)} will be removed. Existing transactions are untouched.`,
              confirmLabel: 'Remove budget',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/budgets/${budget.id}`);
              toast.success('Budget removed');
              modal.close();
              if (onDeleted) onDeleted();
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Remove'
      );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('check'),
    isNew ? 'Set budget' : 'Save budget'
  );

  const modal = openModal({
    title: isNew ? 'Set a budget' : 'Edit budget',
    subtitle: monthLabel(targetMonth),
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'sm',
    initialFocus: limitInput,
  });

  async function save() {
    const raw = String(limitInput.value || '').trim();
    if (!raw || Number(raw) <= 0) {
      error.hidden = false;
      error.textContent = 'Enter a limit greater than zero.';
      limitInput.focus();
      return;
    }
    error.hidden = true;
    const payload = {
      month: targetMonth,
      category_id: categorySelect.value ? Number(categorySelect.value) : null,
      limit: raw,
    };
    modal.setBusy(true);
    try {
      if (isNew) await api.post('/api/budgets', payload);
      else await api.put(`/api/budgets/${budget.id}`, { limit: raw, category_id: payload.category_id });
      toast.success(isNew ? 'Budget set' : 'Budget updated');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Goals
 * ------------------------------------------------------------------ */

export function openGoalDialog({ goal = null, onSaved, onDeleted } = {}) {
  const isNew = !goal;
  const formId = uid('goal-form');

  const nameInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '100',
    required: true,
    placeholder: 'e.g. New laptop',
    value: goal ? goal.name : '',
    id: `${formId}-name`,
  });
  const targetInput = amountValueInput({
    value: goal ? goal.target : '',
    placeholder: '25000',
    id: `${formId}-target`,
  });
  const savedInput = amountValueInput({
    value: goal ? goal.saved : '',
    placeholder: '0',
    id: `${formId}-saved`,
  });
  const dueInput = h('input', {
    class: 'input',
    type: 'date',
    value: goal && goal.due_date ? goal.due_date : '',
    id: `${formId}-due`,
  });
  const colorSelect = h(
    'select',
    { class: 'select', id: `${formId}-color` },
    ...GOAL_COLORS.map((color) =>
      h(
        'option',
        { value: color, selected: (goal ? goal.color : GOAL_COLORS[0]) === color },
        color === '#0f5c4e'
          ? 'Forest'
          : color === '#5d8ed6'
            ? 'Ocean'
            : color === '#8a76c9'
              ? 'Violet'
              : color === '#cf6a8a'
                ? 'Rose'
                : color === '#d9a03f'
                  ? 'Amber'
                  : color === '#4f9f76'
                    ? 'Sage'
                    : 'Slate'
      )
    )
  );
  const noteInput = h('textarea', {
    class: 'textarea',
    rows: '2',
    maxlength: '500',
    placeholder: 'Why this goal matters.',
    id: `${formId}-note`,
  });
  noteInput.value = goal ? goal.note || '' : '';

  const error = errorLine();
  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    field('Goal name', nameInput),
    formRow(
      field(`Target (${store.settings.currency_code || 'NPR'})`, targetInput),
      field('Already saved', savedInput)
    ),
    formRow(field('Target date', dueInput), field('Colour', colorSelect)),
    field('Note', noteInput),
    error
  );

  const deleteButton = isNew
    ? null
    : h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Delete this goal?',
              message: `“${goal.name}” will be removed. The transactions behind your savings are not touched.`,
              confirmLabel: 'Delete goal',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/goals/${goal.id}`);
              toast.success('Goal deleted');
              modal.close();
              if (onDeleted) onDeleted();
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Delete'
      );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('check'),
    isNew ? 'Create goal' : 'Save goal'
  );

  const modal = openModal({
    title: isNew ? 'New savings goal' : 'Edit goal',
    subtitle: 'A target, a date, and a little progress at a time.',
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'md',
    initialFocus: nameInput,
  });

  async function save() {
    if (!nameInput.value.trim()) {
      error.hidden = false;
      error.textContent = 'Give this goal a name.';
      nameInput.focus();
      return;
    }
    if (!targetInput.value || Number(targetInput.value) <= 0) {
      error.hidden = false;
      error.textContent = 'Enter a target greater than zero.';
      targetInput.focus();
      return;
    }
    error.hidden = true;
    const payload = {
      name: nameInput.value.trim(),
      target: targetInput.value,
      saved: savedInput.value || '0',
      due_date: dueInput.value || null,
      color: colorSelect.value,
      note: noteInput.value,
    };
    modal.setBusy(true);
    try {
      if (isNew) await api.post('/api/goals', payload);
      else await api.put(`/api/goals/${goal.id}`, payload);
      toast.success(isNew ? 'Goal created' : 'Goal updated');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}

export function openContributeDialog({ goal, onSaved } = {}) {
  const formId = uid('contribute-form');
  const amountInput = amountValueInput({ placeholder: '500', id: `${formId}-amount` });
  const remaining = Math.max(0, goal.target - goal.saved);
  const hint = h('p', { class: 'field__hint' });
  hint.textContent = remaining
    ? `${money(remaining)} to go. ${money(goal.saved)} saved so far.`
    : 'This goal is already fully funded.';

  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    field(`Amount to add (${store.settings.currency_code || 'NPR'})`, amountInput),
    hint
  );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('plus'),
    'Add savings'
  );

  const modal = openModal({
    title: `Add to ${goal.name}`,
    subtitle: `${money(goal.saved)} of ${money(goal.target)}`,
    body: form,
    footer: [h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'sm',
    initialFocus: amountInput,
  });

  async function save() {
    const raw = String(amountInput.value || '').trim();
    if (!raw || Number(raw) <= 0) {
      toast.error('Enter an amount greater than zero.');
      amountInput.focus();
      return;
    }
    modal.setBusy(true);
    try {
      await api.post(`/api/goals/${goal.id}/contribute`, { amount: raw });
      toast.success('Savings added');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Recurring transactions
 * ------------------------------------------------------------------ */

export function openRecurringDialog({ rule = null, onSaved, onDeleted } = {}) {
  const isNew = !rule;
  const formId = uid('recurring-form');
  let kind = rule ? rule.kind : 'expense';

  const kindControl = h(
    'div',
    { class: 'segmented segmented--wide', role: 'tablist', 'aria-label': 'Transaction type' },
    h(
      'button',
      {
        class: 'segmented__btn',
        type: 'button',
        role: 'tab',
        'data-kind': 'expense',
        'aria-selected': kind === 'expense' ? 'true' : 'false',
        onclick: () => setKind('expense'),
      },
      'Expense'
    ),
    h(
      'button',
      {
        class: 'segmented__btn',
        type: 'button',
        role: 'tab',
        'data-kind': 'income',
        'aria-selected': kind === 'income' ? 'true' : 'false',
        onclick: () => setKind('income'),
      },
      'Income'
    )
  );

  const amountInput = amountValueInput({
    value: rule ? rule.amount : '',
    placeholder: '0.00',
    id: `${formId}-amount`,
  });
  const titleInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '200',
    required: true,
    placeholder: kind === 'income' ? 'e.g. Monthly allowance' : 'e.g. Hostel rent',
    value: rule ? rule.title : '',
    id: `${formId}-title`,
  });
  const categorySelect = h('select', { class: 'select', id: `${formId}-category` });
  const methodSelect = h(
    'select',
    { class: 'select', id: `${formId}-method` },
    h('option', { value: '' }, 'No method'),
    ...methodOptions(rule ? rule.payment_method_id : null)
  );
  const frequencySelect = h(
    'select',
    { class: 'select', id: `${formId}-frequency` },
    ...FREQUENCIES.map((item) =>
      h('option', { value: item.value, selected: (rule ? rule.frequency : 'monthly') === item.value }, item.label)
    )
  );
  const nextInput = h('input', {
    class: 'input',
    type: 'date',
    value: rule ? rule.next_run : isoToday(),
    id: `${formId}-next`,
    required: true,
  });
  const noteInput = h('textarea', {
    class: 'textarea',
    rows: '2',
    maxlength: '1000',
    placeholder: 'Optional note.',
    id: `${formId}-note`,
  });
  noteInput.value = rule ? rule.note || '' : '';

  const activeSwitch = h(
    'button',
    {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': (rule ? rule.active : true) ? 'true' : 'false',
      'aria-label': 'Rule active',
      onclick: (event) => {
        const button = event.currentTarget;
        button.setAttribute('aria-checked', button.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
      },
    }
  );

  function renderCategories() {
    const selected = rule ? rule.category_id : null;
    categorySelect.replaceChildren(
      h('option', { value: '' }, 'Default category'),
      ...categoryOptions(kind, selected)
    );
  }
  renderCategories();

  function setKind(next) {
    kind = next;
    for (const button of kindControl.querySelectorAll('[data-kind]')) {
      button.setAttribute('aria-selected', button.dataset.kind === next ? 'true' : 'false');
    }
    titleInput.placeholder = next === 'income' ? 'e.g. Monthly allowance' : 'e.g. Hostel rent';
    renderCategories();
  }

  const error = errorLine();
  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Type'), kindControl),
    formRow(field(`Amount (${store.settings.currency_code || 'NPR'})`, amountInput), field('Title', titleInput)),
    formRow(field('Category', categorySelect), field('Payment method', methodSelect)),
    formRow(field('Repeats', frequencySelect), field('Next run', nextInput)),
    field('Note', noteInput),
    h(
      'div',
      { class: 'setting-row' },
      h(
        'span',
        { class: 'setting-row__text' },
        h('span', { class: 'setting-row__title' }, 'Active'),
        h('span', { class: 'setting-row__hint' }, 'Paused rules never post automatically.')
      ),
      h('span', { class: 'setting-row__control' }, activeSwitch)
    ),
    error
  );

  const deleteButton = isNew
    ? null
    : h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Delete this recurring rule?',
              message: `“${rule.title}” will stop posting. Transactions it already created are kept.`,
              confirmLabel: 'Delete rule',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/recurring/${rule.id}`);
              toast.success('Recurring rule deleted');
              modal.close();
              if (onDeleted) onDeleted();
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Delete'
      );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('check'),
    isNew ? 'Create rule' : 'Save rule'
  );

  const modal = openModal({
    title: isNew ? 'New recurring transaction' : 'Edit recurring transaction',
    subtitle: 'Rent, subscriptions, and allowance can post themselves.',
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'md',
    initialFocus: amountInput,
  });

  async function save() {
    const raw = String(amountInput.value || '').trim();
    if (!raw || Number(raw) <= 0) {
      error.hidden = false;
      error.textContent = 'Enter an amount greater than zero.';
      amountInput.focus();
      return;
    }
    if (!titleInput.value.trim()) {
      error.hidden = false;
      error.textContent = 'Give this rule a short title.';
      titleInput.focus();
      return;
    }
    error.hidden = true;
    const payload = {
      kind,
      amount: raw,
      title: titleInput.value.trim(),
      category_id: categorySelect.value ? Number(categorySelect.value) : null,
      payment_method_id: methodSelect.value ? Number(methodSelect.value) : null,
      frequency: frequencySelect.value,
      next_run: nextInput.value || isoToday(),
      note: noteInput.value,
      active: activeSwitch.getAttribute('aria-checked') === 'true',
    };
    modal.setBusy(true);
    try {
      if (isNew) await api.post('/api/recurring', payload);
      else await api.put(`/api/recurring/${rule.id}`, payload);
      toast.success(isNew ? 'Recurring rule created' : 'Recurring rule updated');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}

/* ------------------------------------------------------------------ *
 * Categories and payment methods
 * ------------------------------------------------------------------ */

export function openCategoryDialog({ category = null, kind = 'expense', parentId = null, onSaved, onDeleted } = {}) {
  const isNew = !category;
  const formId = uid('category-form');
  let selectedKind = category ? category.kind : kind;

  const kindSelect = h(
    'select',
    { class: 'select', id: `${formId}-kind` },
    h('option', { value: 'expense', selected: selectedKind === 'expense' }, 'Expense'),
    h('option', { value: 'income', selected: selectedKind === 'income' }, 'Income')
  );

  const nameInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '40',
    required: true,
    placeholder: 'e.g. Groceries',
    value: category ? category.name : '',
    id: `${formId}-name`,
  });
  const parentSelect = h('select', { class: 'select', id: `${formId}-parent` });
  const colorPicker = colorInput(category ? category.color : '#7a8494', `${formId}-color`);
  const archivedSwitch = h(
    'button',
    {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': category && category.archived ? 'true' : 'false',
      'aria-label': 'Archived',
      onclick: (event) => {
        const button = event.currentTarget;
        button.setAttribute('aria-checked', button.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
      },
    }
  );

  function renderParents() {
    const selected = category ? category.parent_id : parentId;
    const options = [h('option', { value: '' }, 'No parent category')];
    for (const item of activeCategories(selectedKind)) {
      if (category && item.id === category.id) continue;
      if (item.parent_id) continue;
      options.push(
        h('option', { value: item.id, selected: Number(selected) === Number(item.id) }, item.name)
      );
    }
    parentSelect.replaceChildren(...options);
    parentSelect.disabled = Boolean(category && category.children > 0);
  }
  renderParents();

  kindSelect.addEventListener('change', () => {
    selectedKind = kindSelect.value;
    renderParents();
  });

  const error = errorLine();
  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    field('Name', nameInput),
    formRow(field('Type', kindSelect, { hint: category ? 'Changing type is only allowed before use.' : '' }), field('Parent', parentSelect)),
    formRow(
      field('Colour', colorPicker),
      field(
        'Archived',
        h('span', { class: 'row' }, archivedSwitch, h('span', { class: 'small muted' }, 'Hide from new entries'))
      )
    ),
    error
  );

  const deleteButton = isNew
    ? null
    : h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Delete this category?',
              message: `“${category.name}” can only be deleted when nothing uses it. Existing history is never rewritten.`,
              confirmLabel: 'Delete category',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/finance/categories/${category.id}`);
              toast.success('Category deleted');
              modal.close();
              if (onDeleted) onDeleted();
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Delete'
      );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('check'),
    isNew ? 'Add category' : 'Save category'
  );

  const modal = openModal({
    title: isNew ? 'New category' : 'Edit category',
    subtitle: 'Categories keep charts, budgets and exports meaningful.',
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'sm',
    initialFocus: nameInput,
  });

  async function save() {
    if (!nameInput.value.trim()) {
      error.hidden = false;
      error.textContent = 'Give this category a name.';
      nameInput.focus();
      return;
    }
    error.hidden = true;
    const payload = {
      name: nameInput.value.trim(),
      kind: kindSelect.value,
      parent_id: parentSelect.value ? Number(parentSelect.value) : null,
      color: colorPicker.value,
      archived: archivedSwitch.getAttribute('aria-checked') === 'true',
    };
    modal.setBusy(true);
    try {
      if (isNew) await api.post('/api/finance/categories', payload);
      else await api.put(`/api/finance/categories/${category.id}`, payload);
      toast.success(isNew ? 'Category added' : 'Category saved');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}

export function openMethodDialog({ method = null, onSaved, onDeleted } = {}) {
  const isNew = !method;
  const formId = uid('method-form');
  const nameInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '40',
    required: true,
    placeholder: 'e.g. eSewa',
    value: method ? method.name : '',
    id: `${formId}-name`,
  });
  const archivedSwitch = h(
    'button',
    {
      class: 'switch',
      type: 'button',
      role: 'switch',
      'aria-checked': method && method.archived ? 'true' : 'false',
      'aria-label': 'Archived',
      onclick: (event) => {
        const button = event.currentTarget;
        button.setAttribute('aria-checked', button.getAttribute('aria-checked') === 'true' ? 'false' : 'true');
      },
    }
  );

  const form = h(
    'form',
    {
      class: 'stack',
      id: formId,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    field('Method name', nameInput),
    field(
      'Archived',
      h('span', { class: 'row' }, archivedSwitch, h('span', { class: 'small muted' }, 'Hide from new transactions'))
    )
  );

  const deleteButton = isNew
    ? null
    : h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          style: { marginRight: 'auto' },
          onclick: async () => {
            const ok = await confirmDialog({
              title: 'Delete this payment method?',
              message: 'It can only be deleted when no transactions or recurring rules use it.',
              confirmLabel: 'Delete method',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.delete(`/api/finance/methods/${method.id}`);
              toast.success('Payment method deleted');
              modal.close();
              if (onDeleted) onDeleted();
            } catch (err) {
              toastError(err);
            }
          },
        },
        icon('trash'),
        'Delete'
      );

  const saveButton = h(
    'button',
    { class: 'btn btn--primary', type: 'submit', form: formId },
    icon('check'),
    isNew ? 'Add method' : 'Save method'
  );

  const modal = openModal({
    title: isNew ? 'New payment method' : 'Edit payment method',
    subtitle: 'Cash, card, wallet — whatever you actually use.',
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'sm',
    initialFocus: nameInput,
  });

  async function save() {
    if (!nameInput.value.trim()) {
      toast.error('Give this method a name.');
      nameInput.focus();
      return;
    }
    modal.setBusy(true);
    try {
      const payload = {
        name: nameInput.value.trim(),
        archived: archivedSwitch.getAttribute('aria-checked') === 'true',
      };
      if (isNew) await api.post('/api/finance/methods', payload);
      else await api.put(`/api/finance/methods/${method.id}`, payload);
      toast.success(isNew ? 'Payment method added' : 'Payment method saved');
      modal.close();
      if (onSaved) onSaved();
    } catch (err) {
      modal.setBusy(false);
      toastError(err);
    }
  }
}
