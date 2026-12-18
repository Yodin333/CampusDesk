import { h, fill, uid } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { openModal, confirmDialog } from '../lib/modal.js';
import { toast, toastError } from '../lib/toast.js';
import { store } from '../lib/store.js';
import { field, formRow } from '../lib/ui.js';

const PRIORITIES = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const REPEATS = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Every weekday' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'yearly', label: 'Every year' },
];

function tagEditor(initial = []) {
  const tags = [...initial];
  const wrap = h('div', { class: 'tag-editor' });
  const input = h('input', {
    type: 'text',
    placeholder: tags.length ? 'Add another…' : 'Add a tag and press Enter',
    'aria-label': 'Add tag',
  });

  function render() {
    fill(
      wrap,
      ...tags.map((tag) =>
        h(
          'span',
          { class: 'tag' },
          tag,
          h(
            'button',
            {
              type: 'button',
              'aria-label': `Remove tag ${tag}`,
              onclick: () => {
                const index = tags.indexOf(tag);
                if (index >= 0) tags.splice(index, 1);
                render();
                input.focus();
              },
            },
            icon('x', 'icon icon--xs')
          )
        )
      ),
      input
    );
  }

  function add(raw) {
    const clean = String(raw || '').trim().replace(/^#/, '').replace(/\s+/g, ' ').slice(0, 30);
    if (!clean) return;
    if (tags.some((tag) => tag.toLowerCase() === clean.toLowerCase())) return;
    if (tags.length >= 12) {
      toast.error('A task can have up to 12 tags.');
      return;
    }
    tags.push(clean);
    input.value = '';
    render();
    input.focus();
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      add(input.value);
    } else if (event.key === 'Backspace' && !input.value && tags.length) {
      tags.pop();
      render();
      input.focus();
    }
  });
  input.addEventListener('blur', () => {
    if (input.value.trim()) add(input.value);
  });

  render();
  wrap.addEventListener('click', (event) => {
    if (event.target === wrap) input.focus();
  });
  return { el: wrap, get value() { return [...tags]; } };
}

function priorityPicker(initial = 'medium') {
  let value = initial;
  const wrap = h('div', { class: 'priority-options', role: 'group', 'aria-label': 'Priority' });
  const buttons = [];
  for (const option of PRIORITIES) {
    const button = h(
      'button',
      {
        type: 'button',
        class: `chip chip--button priority--${option.value}`,
        'aria-pressed': option.value === value ? 'true' : 'false',
        onclick: () => {
          value = option.value;
          for (const btn of buttons) btn.setAttribute('aria-pressed', btn.dataset.value === value ? 'true' : 'false');
        },
      },
      h('span', { class: 'dot' }),
      option.label
    );
    button.dataset.value = option.value;
    buttons.push(button);
    wrap.appendChild(button);
  }
  return { el: wrap, get value() { return value; } };
}

function subtaskEditor(initialRows = [], taskId = null) {
  const rows = initialRows.map((row) => ({
    key: row.id ? `db-${row.id}` : `new-${uid('sub')}`,
    id: row.id || null,
    title: row.title,
    done: Boolean(row.done),
    removed: false,
  }));
  const list = h('div', { class: 'subtask-editor' });
  const newInput = h('input', { class: 'input', type: 'text', placeholder: 'Add a step…', 'aria-label': 'New subtask' });

  function render() {
    fill(
      list,
      ...rows
        .filter((row) => !row.removed)
        .map((row, index) =>
          h(
            'div',
            { class: 'subtask-editor__row' },
            h(
              'button',
              {
                class: 'check',
                type: 'button',
                'aria-pressed': row.done ? 'true' : 'false',
                'aria-label': row.done ? 'Mark step as not done' : 'Mark step as done',
                style: { width: '20px', height: '20px' },
                onclick: (event) => {
                  row.done = !row.done;
                  const btn = event.currentTarget;
                  btn.setAttribute('aria-pressed', row.done ? 'true' : 'false');
                  btn.classList.toggle('is-done', row.done);
                  if (row.id && taskId) {
                    api.put(`/api/subtasks/${row.id}`, { done: row.done }).catch((err) => toastError(err));
                  }
                },
              },
              icon('check', 'icon')
            ),
            h('input', {
              class: 'input',
              type: 'text',
              value: row.title,
              maxlength: '200',
              'aria-label': `Step ${index + 1}`,
              oninput: (event) => {
                row.title = event.target.value;
              },
              style: row.done ? { textDecoration: 'line-through', color: 'var(--muted)' } : {},
            }),
            h(
              'button',
              {
                class: 'icon-btn icon-btn--ghost',
                type: 'button',
                style: { width: '28px', height: '28px' },
                'aria-label': 'Remove step',
                onclick: () => {
                  if (row.id && taskId) {
                    api.delete(`/api/subtasks/${row.id}`).catch((err) => toastError(err));
                  }
                  row.removed = true;
                  render();
                },
              },
              icon('x', 'icon icon--sm')
            )
          )
        )
    );
  }

  newInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      const title = newInput.value.trim();
      if (!title) return;
      rows.push({ key: `new-${uid('sub')}`, id: null, title, done: false, removed: false });
      newInput.value = '';
      render();
      newInput.focus();
    }
  });

  render();

  return {
    el: h(
      'div',
      { class: 'stack', style: { gap: '6px' } },
      list,
      h('div', { class: 'subtask-editor__add' }, newInput, h('button', { class: 'btn btn--sm', type: 'button', onclick: () => newInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })) }, icon('plus'), 'Add'))
    ),
    rows,
    async sync(taskIdToUse) {
      const pending = [];
      for (const row of rows) {
        if (row.removed) continue;
        if (row.id) {
          pending.push(api.put(`/api/subtasks/${row.id}`, { title: row.title, done: row.done }));
        } else if (row.title.trim()) {
          pending.push(api.post(`/api/tasks/${taskIdToUse}/subtasks`, { title: row.title.trim(), done: row.done }));
        }
      }
      await Promise.all(pending);
    },
  };
}

function selectOptions(options, value, placeholder) {
  return [
    placeholder ? h('option', { value: '' }, placeholder) : null,
    ...options.map((option) =>
      h('option', { value: option.value, selected: String(option.value) === String(value) }, option.label)
    ),
  ];
}

/**
 * Create or edit a task. Fetches the full task (with subtasks) before opening.
 */
export async function openTaskDialog({ task = null, defaults = {}, onSaved, onDeleted } = {}) {
  let full = null;
  if (task && task.id) {
    try {
      full = await api.task(task.id);
    } catch (err) {
      toastError(err, 'Could not open that task.');
      return;
    }
  }

  const data = full || {
    title: defaults.title || '',
    description: defaults.description || '',
    subject: defaults.subject || store.settings.task_list || 'General',
    priority: defaults.priority || 'medium',
    status: 'todo',
    due_date: defaults.due_date || null,
    reminder_at: defaults.reminder_at || null,
    repeat_rule: defaults.repeat_rule || 'none',
    tags: defaults.tags || [],
    note_id: defaults.note_id ?? null,
    subtasks: [],
    archived: false,
  };
  const isNew = !full;

  let notes = [];
  try {
    const result = await api.notes({ limit: 200, sort: 'updated' });
    notes = result.items.filter((note) => !note.deleted_at);
  } catch {
    notes = [];
  }

  const titleInput = h('input', {
    class: 'title-input',
    type: 'text',
    value: data.title,
    placeholder: 'What needs doing?',
    maxlength: '200',
    required: true,
    'aria-label': 'Task title',
  });
  const description = h('textarea', {
    class: 'textarea',
    rows: '3',
    placeholder: 'Add context, links, or a short plan…',
    'aria-label': 'Description',
  });
  description.value = data.description || '';

  const dueInput = h('input', { class: 'input', type: 'date', value: data.due_date || '' });
  const reminderInput = h('input', {
    class: 'input',
    type: 'datetime-local',
    value: data.reminder_at || '',
  });
  const listInput = h('input', {
    class: 'input',
    type: 'text',
    value: data.subject || 'General',
    placeholder: 'e.g. College, Personal, Work',
    maxlength: '60',
    list: 'task-list-options',
    'aria-label': 'List',
  });
  const listDatalist = h('datalist', { id: 'task-list-options' });
  for (const listName of new Set([...(store.tasksMeta.lists || []), 'General', data.subject].filter(Boolean))) {
    listDatalist.appendChild(h('option', { value: listName }));
  }

  const priority = priorityPicker(data.priority || 'medium');
  const statusSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Status' },
    ...selectOptions(
      [
        { value: 'todo', label: 'To do' },
        { value: 'in_progress', label: 'In progress' },
        { value: 'done', label: 'Done' },
      ],
      data.status || 'todo'
    )
  );
  const repeatSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Repeat' },
    ...selectOptions(REPEATS, data.repeat_rule || 'none')
  );
  const noteSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Linked note' },
    ...selectOptions(
      notes.map((note) => ({ value: note.id, label: note.title || 'Untitled note' })),
      data.note_id || '',
      'No linked note'
    )
  );
  const tags = tagEditor(data.tags || []);
  const subtasks = subtaskEditor(data.subtasks || [], full ? full.id : null);

  const errorLine = h('p', { class: 'field__error', hidden: true });

  const form = h(
    'form',
    {
      class: 'task-form',
      id: 'task-form',
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        save();
      },
    },
    h(
      'div',
      { class: 'task-form__top' },
      titleInput,
      field('Notes', description, { hint: 'Markdown-free plain text. Keep it short and useful.' })
    ),
    h(
      'div',
      { class: 'modal__section' },
      h('p', { class: 'modal__section-title' }, 'Schedule'),
      formRow(
        field('Due date', dueInput),
        field('Reminder', reminderInput, { hint: 'Shown in your notification panel.' })
      ),
      formRow(
        field('List', listInput),
        field('Priority', priority.el)
      ),
      listDatalist,
      formRow(
        field('Status', statusSelect),
        field('Repeat', repeatSelect, {
          hint: data.repeat_rule && data.repeat_rule !== 'none' ? 'Completing this task will schedule the next one.' : '',
        })
      )
    ),
    h(
      'div',
      { class: 'modal__section' },
      h('p', { class: 'modal__section-title' }, 'Organise'),
      field('Tags', tags.el),
      field('Linked note', noteSelect, { hint: 'Attach a note so the task and its context stay together.' }),
      field('Steps', subtasks.el)
    ),
    errorLine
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
              title: 'Delete this task?',
              message: `“${data.title || 'This task'}” will be removed. Recurring history is kept as separate tasks.`,
              confirmLabel: 'Delete task',
              danger: true,
            });
            if (!ok) return;
            try {
              await api.deleteTask(full.id);
              toast.success('Task deleted');
              modal.close();
              store.refresh();
              if (onDeleted) onDeleted(full.id);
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
    { class: 'btn btn--primary', type: 'submit', form: 'task-form' },
    icon('check'),
    isNew ? 'Add task' : 'Save changes'
  );

  const modal = openModal({
    title: isNew ? 'New task' : 'Edit task',
    subtitle: isNew ? 'A clear next step is easier to start.' : `Created ${new Date(data.created_at || Date.now()).toLocaleDateString()}`,
    body: form,
    footer: [deleteButton, h('button', { class: 'btn', type: 'button', onclick: () => modal.close() }, 'Cancel'), saveButton],
    size: 'lg',
  });

  form.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      save();
    }
  });

  async function save() {
    const title = titleInput.value.trim();
    if (!title) {
      titleInput.focus();
      errorLine.textContent = 'Give the task a short title first.';
      errorLine.hidden = false;
      titleInput.setAttribute('aria-invalid', 'true');
      return;
    }
    errorLine.hidden = true;
    titleInput.removeAttribute('aria-invalid');
    const payload = {
      title,
      description: description.value,
      subject: listInput.value.trim() || 'General',
      priority: priority.value,
      status: statusSelect.value,
      due_date: dueInput.value || null,
      reminder_at: reminderInput.value || null,
      repeat_rule: repeatSelect.value,
      tags: tags.value,
      note_id: noteSelect.value ? Number(noteSelect.value) : null,
    };

    modal.setBusy(true);
    saveButton.textContent = '';
    saveButton.append(h('span', { class: 'spinner' }), isNew ? ' Adding…' : ' Saving…');
    try {
      let saved;
      if (isNew) {
        saved = await api.createTask({ ...payload, client_id: uid('task') });
      } else {
        saved = await api.updateTask(full.id, payload);
      }
      await subtasks.sync(saved.id);
      toast.success(isNew ? 'Task added' : 'Task saved');
      modal.close();
      store.refresh();
      if (onSaved) onSaved(saved);
      if (saved.next_task_id && !isNew) {
        toast.info('The next occurrence has been scheduled.');
      }
    } catch (err) {
      modal.setBusy(false);
      saveButton.replaceChildren(icon('check'), isNew ? 'Add task' : 'Save changes');
      toastError(err);
    }
  }

  return modal;
}
