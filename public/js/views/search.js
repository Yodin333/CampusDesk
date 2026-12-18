import { h, fill, debounce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { emptyState, errorState, loadingBlock } from '../lib/ui.js';
import { taskRow, transactionRow } from '../lib/rows.js';
import { relativeTime } from '../lib/format.js';

function noteResultRow(note, onOpen) {
  return h(
    'div',
    {
      class: 'mini-row',
      role: 'button',
      tabindex: '0',
      'aria-label': `Open note ${note.title || 'Untitled note'}`,
      onclick: () => onOpen(note),
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(note);
        }
      },
    },
    h('span', { class: 'mini-row__icon' }, icon(note.pinned ? 'pin' : 'file-text', 'icon')),
    h(
      'span',
      { class: 'mini-row__main' },
      h('span', { class: 'mini-row__title' }, note.title || 'Untitled note'),
      h(
        'span',
        { class: 'mini-row__meta' },
        h('span', null, note.folder || 'General'),
        h('span', null, '·'),
        h('span', null, relativeTime(note.updated_at))
      ),
      note.excerpt ? h('span', { class: 'small muted truncate' }, note.excerpt) : null
    )
  );
}

function resultCard({ iconName, title, subtitle = null, rows, emptyText }) {
  const card = h(
    'section',
    { class: 'card card--flush' },
    h(
      'header',
      { class: 'card__head card__head--bordered' },
      h(
        'div',
        { style: { minWidth: '0' } },
        h('h2', { class: 'card__title' }, icon(iconName, 'icon'), title),
        subtitle ? h('p', { class: 'card__sub' }, subtitle) : null
      )
    )
  );
  if (rows.length) card.appendChild(h('div', { class: 'mini-list' }, ...rows));
  else card.appendChild(h('p', { class: 'card__body small muted', style: { margin: '0' } }, emptyText));
  return card;
}

function suggestionChips() {
  const seen = new Set();
  const values = [];
  const push = (value) => {
    const clean = String(value || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    values.push(clean);
  };
  for (const tag of store.notesMeta.tags || []) push(tag);
  for (const tag of store.tasksMeta.tags || []) push(tag);
  for (const category of store.financeMeta.categories || []) push(category.name);
  return values.slice(0, 10);
}

export async function render(container, ctx) {
  const state = {
    q: (ctx.query.get('q') || '').trim(),
    data: null,
    loading: false,
    error: null,
    controller: null,
    request: 0,
  };

  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const subtitle = h(
    'p',
    { class: 'view__sub' },
    'Tasks, notes, transactions and the details inside them.'
  );

  const input = h('input', {
    class: 'input input--lg',
    type: 'search',
    placeholder: 'Search everything…',
    'aria-label': 'Search everything',
    autocomplete: 'off',
    spellcheck: 'false',
    value: state.q,
    style: { flex: '1' },
  });

  const clearButton = h(
    'button',
    {
      class: 'icon-btn icon-btn--ghost',
      type: 'button',
      'aria-label': 'Clear search',
      title: 'Clear',
      hidden: !state.q,
      onclick: () => {
        input.value = '';
        state.q = '';
        clearButton.hidden = true;
        resultsHost.replaceChildren(suggestionsCard());
        syncHash();
        input.focus();
      },
    },
    icon('x')
  );

  const form = h(
    'form',
    {
      class: 'card',
      role: 'search',
      style: { padding: '10px 12px' },
      onsubmit: (event) => {
        event.preventDefault();
        runSearch(input.value);
      },
    },
    h(
      'div',
      { class: 'input-icon', style: { flex: '1' } },
      icon('search'),
      input,
      clearButton
    )
  );

  const header = h(
    'div',
    { class: 'view__header' },
    h('div', { class: 'view__heading' }, h('h2', { class: 'view__title' }, 'Search'), subtitle),
    h(
      'div',
      { class: 'view__actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ctx.openSearch(input.value) },
        icon('command'),
        'Quick search'
      )
    )
  );

  const resultsHost = h('div', { class: 'stack', 'aria-live': 'polite' });
  view.append(header, form, resultsHost);

  function syncHash() {
    try {
      history.replaceState(null, '', ctx.hrefFor('search', { q: state.q }));
    } catch {
      /* ignore */
    }
  }

  function suggestionsCard() {
    const chips = suggestionChips();
    return h(
      'section',
      { class: 'card' },
      h(
        'div',
        { class: 'card__body', style: { display: 'grid', gap: '14px' } },
        emptyState({
          icon: 'search',
          title: 'Search the whole workspace',
          text: 'Titles, descriptions, note bodies, tags, folders, categories and transaction notes are all included.',
        }),
        chips.length
          ? h(
              'div',
              { class: 'stack', style: { gap: '8px' } },
              h('p', { class: 'small muted', style: { margin: '0' } }, 'Try a tag or category'),
              h(
                'div',
                { class: 'row', style: { gap: '6px' } },
                ...chips.map((chip) =>
                  h(
                    'button',
                    {
                      class: 'chip chip--button',
                      type: 'button',
                      onclick: () => {
                        input.value = chip;
                        runSearch(chip);
                        input.focus();
                      },
                    },
                    chip
                  )
                )
              )
            )
          : null
      )
    );
  }

  function paint() {
    clearButton.hidden = !state.q;
    if (!state.q) {
      fill(resultsHost, suggestionsCard());
      return;
    }
    if (state.loading) {
      fill(resultsHost, h('div', { class: 'card' }, h('div', { class: 'card__body' }, loadingBlock({ rows: 3 }))));
      return;
    }
    if (state.error) {
      fill(
        resultsHost,
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'card__body' },
            errorState({
              title: 'Search is unavailable',
              text: state.error,
              onRetry: () => runSearch(state.q),
            })
          )
        )
      );
      return;
    }
    const data = state.data;
    if (!data) return;
    if (!data.total) {
      fill(
        resultsHost,
        h(
          'section',
          { class: 'card' },
          h(
            'div',
            { class: 'card__body' },
            emptyState({
              icon: 'search',
              title: `No matches for “${state.q}”`,
              text: 'Try a shorter word, a tag, or a category name.',
              actions: h(
                'button',
                {
                  class: 'btn btn--sm',
                  type: 'button',
                  onclick: () => {
                    input.value = '';
                    state.q = '';
                    paint();
                    syncHash();
                    input.focus();
                  },
                },
                'Clear search'
              ),
            })
          )
        )
      );
      return;
    }

    const tasks = (data.tasks || []).map((task) =>
      taskRow(task, {
        onOpen: (item) => ctx.openTask({ task: item, onSaved: () => runSearch(state.q, { quiet: true }) }),
        onToggle: (item) => toggleTask(item),
      })
    );
    const notes = (data.notes || []).map((note) => noteResultRow(note, (item) => ctx.openNote(item.id)));
    const transactions = (data.transactions || []).map((tx) =>
      transactionRow(tx, {
        showDate: true,
        onOpen: (item) =>
          ctx.openTransaction({
            transaction: item,
            onSaved: () => runSearch(state.q, { quiet: true }),
            onDeleted: () => runSearch(state.q, { quiet: true }),
          }),
      })
    );

    fill(
      resultsHost,
      resultCard({
        iconName: 'check-circle',
        title: 'Tasks',
        subtitle: data.tasks.length ? `${data.tasks.length} match${data.tasks.length === 1 ? '' : 'es'}` : null,
        rows: tasks,
        emptyText: 'No tasks match.',
      }),
      resultCard({
        iconName: 'file-text',
        title: 'Notes',
        subtitle: data.notes.length ? `${data.notes.length} match${data.notes.length === 1 ? '' : 'es'}` : null,
        rows: notes,
        emptyText: 'No notes match.',
      }),
      resultCard({
        iconName: 'wallet',
        title: 'Transactions',
        subtitle: data.transactions.length
          ? `${data.transactions.length} match${data.transactions.length === 1 ? '' : 'es'}`
          : null,
        rows: transactions,
        emptyText: 'No transactions match.',
      }),
      h(
        'p',
        { class: 'small muted', style: { margin: '0', padding: '0 2px' } },
        'Showing up to 25 of each kind. Refine the words to narrow things down.'
      )
    );
  }

  async function toggleTask(task) {
    const completing = task.status !== 'done';
    try {
      const result = await api.updateTask(task.id, { status: completing ? 'done' : 'todo' });
      if (completing && result.next_task_id) toast.info('Task completed — the next occurrence is scheduled.');
      else toast.undo(completing ? 'Task completed' : 'Task reopened', async () => {
        try {
          await api.updateTask(task.id, { status: completing ? 'todo' : 'done' });
          runSearch(state.q, { quiet: true });
        } catch (err) {
          toastError(err);
        }
      });
      await store.refresh();
      runSearch(state.q, { quiet: true });
    } catch (err) {
      toastError(err);
    }
  }

  async function runSearch(raw, { quiet = false } = {}) {
    const q = String(raw || '').trim();
    state.q = q;
    state.error = null;
    syncHash();
    if (state.controller) state.controller.abort();
    if (!q) {
      state.data = null;
      state.loading = false;
      paint();
      return;
    }
    const token = ++state.request;
    state.controller = new AbortController();
    if (!quiet) state.loading = true;
    paint();
    try {
      const data = await api.get(
        '/api/search',
        { q, limit: 25 },
        { signal: state.controller.signal }
      );
      if (token !== state.request) return;
      state.data = data;
      state.error = null;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (token !== state.request) return;
      state.data = null;
      state.error = err.message || 'Please try again.';
    } finally {
      if (token === state.request) {
        state.loading = false;
        paint();
      }
    }
  }

  const debounced = debounce(() => runSearch(input.value), 240);
  input.addEventListener('input', () => {
    clearButton.hidden = !input.value;
    if (!input.value.trim()) {
      debounced.cancel();
      runSearch('');
      return;
    }
    debounced();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      debounced.cancel();
      input.value = '';
      runSearch('');
    }
  });

  if (state.q) {
    input.value = state.q;
    await runSearch(state.q);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  } else {
    paint();
    setTimeout(() => {
      if (window.innerWidth > 760) input.focus();
    }, 60);
  }

  return () => {
    debounced.cancel();
    if (state.controller) state.controller.abort();
  };
}
