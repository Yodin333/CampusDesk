import { h, fill, debounce } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { openMenu } from '../lib/menu.js';
import { confirmDialog } from '../lib/modal.js';
import { openTaskDialog } from '../dialogs/task-dialog.js';
import { openTemplateDialog } from '../dialogs/notes-dialogs.js';
import { emptyState, errorState, NOTE_COLORS } from '../lib/ui.js';
import { excerpt, relativeTime, wordCount } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';

const VIEWS = [
  { value: 'all', label: 'All notes', icon: 'file-text' },
  { value: 'favorites', label: 'Favorites', icon: 'star' },
  { value: 'pinned', label: 'Pinned', icon: 'pin' },
  { value: 'archive', label: 'Archive', icon: 'archive' },
  { value: 'trash', label: 'Trash', icon: 'trash' },
];

const SORTS = [
  { value: 'updated', label: 'Last edited' },
  { value: 'created', label: 'Date created' },
  { value: 'title', label: 'Title' },
];

const COLOR_NAMES = {
  default: 'No colour',
  amber: 'Amber',
  rose: 'Rose',
  violet: 'Violet',
  blue: 'Blue',
  green: 'Green',
  slate: 'Slate',
};

const MODES = [
  { value: 'write', label: 'Write' },
  { value: 'split', label: 'Split' },
  { value: 'preview', label: 'Preview' },
];

const MODE_KEY = 'campusdesk:note-mode';

function cleanView(raw) {
  const value = String(raw || 'all');
  return VIEWS.some((view) => view.value === value) ? value : 'all';
}

function cleanSort(raw) {
  const value = String(raw || '');
  return SORTS.some((sort) => sort.value === value) ? value : '';
}

function storedMode() {
  try {
    const value = localStorage.getItem(MODE_KEY);
    if (MODES.some((mode) => mode.value === value)) return value;
  } catch {
    /* private mode */
  }
  return window.innerWidth < 900 ? 'write' : 'split';
}

function notePayload(note, patch = {}) {
  return {
    title: note.title || '',
    content: note.content || '',
    folder: note.folder || 'General',
    tags: note.tags || [],
    color: note.color || 'default',
    pinned: Boolean(note.pinned),
    favorite: Boolean(note.favorite),
    archived: Boolean(note.archived),
    ...patch,
  };
}

export async function render(container, ctx) {
  let mode = storedMode();
  const state = {
    view: cleanView(ctx.query.get('view')),
    folder: ctx.query.get('folder') || '',
    q: ctx.query.get('q') || '',
    sort: cleanSort(ctx.query.get('sort')) || store.settings.notes_sort || 'updated',
    notes: [],
    total: 0,
    note: null,
    loading: true,
    editorLoading: false,
    listError: null,
    error: null,
    dirty: false,
    saving: false,
    saveError: false,
    refreshListAfterSave: false,
    listRequest: 0,
  };

  let refs = {};

  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const subtitle = h('p', { class: 'view__sub' }, 'Loading your notes…');
  const header = h(
    'div',
    { class: 'view__header' },
    h('div', { class: 'view__heading' }, h('h2', { class: 'view__title' }, 'Notes'), subtitle),
    h(
      'div',
      { class: 'view__actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => createFromTemplate() },
        icon('sparkles'),
        'Template'
      ),
      h(
        'button',
        { class: 'btn btn--primary', type: 'button', onclick: () => createNote() },
        icon('plus'),
        'New note'
      )
    )
  );

  const sidebar = h('aside', { class: 'notes-side', 'aria-label': 'Note filters' });
  const listPanel = h('section', { class: 'notes-list', 'aria-label': 'Notes' });
  const listScroll = h('div', { class: 'notes-list__scroll' });

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search notes…',
    'aria-label': 'Search notes',
    value: state.q,
    autocomplete: 'off',
  });
  const sortSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Sort notes' },
    ...SORTS.map((sort) => h('option', { value: sort.value, selected: state.sort === sort.value }, sort.label))
  );
  const folderToggle = h(
    'button',
    {
      class: 'icon-btn icon-btn--ghost',
      type: 'button',
      'aria-label': 'Show folders',
      title: 'Folders',
      'aria-expanded': 'false',
      onclick: () => {
        const open = !shell.classList.contains('show-folders');
        shell.classList.toggle('show-folders', open);
        folderToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      },
    },
    icon('folder')
  );
  const listLabel = h('span', { class: 'notes-list__label', style: { padding: '0' } }, 'Notes');
  const emptyTrashButton = h(
    'button',
    { class: 'btn btn--sm btn--ghost', type: 'button', hidden: true, onclick: () => emptyTrash() },
    icon('trash'),
    'Empty trash'
  );
  const listMeta = h(
    'div',
    { class: 'row', style: { justifyContent: 'space-between', gap: '8px', padding: '0 12px' } },
    listLabel,
    emptyTrashButton
  );

  const listHead = h(
    'div',
    { class: 'notes-list__head' },
    h(
      'div',
      { class: 'notes-list__tools' },
      folderToggle,
      h('div', { class: 'input-icon' }, icon('search'), searchInput),
      sortSelect
    ),
    listMeta
  );

  listPanel.append(listHead, listScroll);
  const editor = h('section', { class: 'notes-editor', 'aria-label': 'Note editor' });
  const shell = h('div', { class: 'notes-shell' }, sidebar, listPanel, editor);
  view.append(header, shell);

  /* ---------------------------------------------------------------- *
   * URL + list state
   * ---------------------------------------------------------------- */

  function syncHash() {
    const params = {
      view: state.view !== 'all' ? state.view : '',
      folder: state.folder || '',
      q: state.q || '',
      sort: state.sort !== (store.settings.notes_sort || 'updated') ? state.sort : '',
      note: state.note ? state.note.id : '',
    };
    try {
      history.replaceState(null, '', ctx.hrefFor('notes', params));
    } catch {
      /* ignore */
    }
  }

  function paintSubtitle() {
    if (state.error) {
      subtitle.textContent = 'Something went wrong loading notes.';
      return;
    }
    if (state.loading) {
      subtitle.textContent = 'Loading your notes…';
      return;
    }
    const count = state.total;
    subtitle.textContent = `${count} ${count === 1 ? 'note' : 'notes'} ${
      state.view === 'trash' ? 'in the trash' : state.folder ? `in ${state.folder}` : 'across your workspace'
    }`;
  }

  function paintSidebar() {
    const meta = store.notesMeta;
    const counts = meta.counts || {};
    const viewCounts = {
      all: Number(counts.visible) || 0,
      favorites: Number(meta.favorite) || 0,
      pinned: Number(meta.pinned) || 0,
      archive: Number(meta.archived) || 0,
      trash: Number(counts.trash) || 0,
    };

    const filters = VIEWS.map((item) =>
      h(
        'button',
        {
          class: `notes-filter ${state.view === item.value ? 'is-active' : ''}`,
          type: 'button',
          'aria-pressed': state.view === item.value ? 'true' : 'false',
          onclick: () => {
            state.view = item.value;
            state.folder = '';
            loadList();
            paintSidebar();
            syncHash();
          },
        },
        icon(item.icon),
        h('span', null, item.label),
        h('span', { class: 'notes-filter__count' }, String(viewCounts[item.value] ?? ''))
      )
    );

    const folders = (meta.folders || []).map((folder) =>
      h(
        'button',
        {
          class: `notes-filter ${state.folder === folder ? 'is-active' : ''}`,
          type: 'button',
          'aria-pressed': state.folder === folder ? 'true' : 'false',
          onclick: () => {
            state.folder = state.folder === folder ? '' : folder;
            if (state.view === 'archive' && state.folder) state.view = 'all';
            loadList();
            paintSidebar();
            syncHash();
          },
        },
        h('span', { class: 'notes-folder-dot' }),
        h('span', null, folder)
      )
    );

    fill(
      sidebar,
      h(
        'button',
        { class: 'btn btn--primary notes-side__new', type: 'button', onclick: () => createNote() },
        icon('plus'),
        'New note'
      ),
      h('div', { class: 'notes-side__label' }, 'Library'),
      ...filters,
      h('div', { class: 'notes-side__label' }, 'Folders'),
      folders.length
        ? folders
        : h('p', { class: 'small muted', style: { padding: '4px 8px', margin: '0' } }, 'Folders appear as you use them.'),
      h('span', { style: { flex: '1' } }),
      h(
        'button',
        { class: 'notes-filter', type: 'button', onclick: () => createFromTemplate() },
        icon('sparkles'),
        h('span', null, 'Templates'),
        h('span', { class: 'notes-filter__count' }, String(7))
      )
    );
  }

  function paintList() {
    paintSubtitle();
    listLabel.textContent = `${VIEWS.find((item) => item.value === state.view)?.label || 'Notes'}${
      state.total ? ` · ${state.total}` : ''
    }`;
    emptyTrashButton.hidden = state.view !== 'trash' || state.total === 0;

    if (state.listError) {
      fill(
        listScroll,
        h(
          'div',
          { class: 'stack', style: { padding: '16px' } },
          errorState({ title: 'Could not load notes', text: state.listError, onRetry: () => loadList() })
        )
      );
      return;
    }

    if (state.loading) {
      fill(
        listScroll,
        h(
          'div',
          { class: 'stack', style: { padding: '12px', gap: '8px' } },
          ...Array.from({ length: 5 }, () =>
            h('div', { class: 'skeleton skeleton--row', style: { height: '58px' } })
          )
        )
      );
      return;
    }

    if (!state.notes.length) {
      const filtered = Boolean(state.q || state.folder);
      fill(
        listScroll,
        h(
          'div',
          { class: 'notes-empty' },
          emptyState({
            icon: state.view === 'trash' ? 'trash' : 'file-text',
            title:
              state.view === 'trash'
                ? 'Trash is empty'
                : filtered
                  ? 'No notes match'
                  : state.view === 'archive'
                    ? 'Nothing archived'
                    : state.view === 'favorites'
                      ? 'No favorites yet'
                      : state.view === 'pinned'
                        ? 'No pinned notes'
                        : 'A blank page, ready',
            text:
              state.view === 'trash'
                ? 'Deleted notes wait here until you remove them for good.'
                : filtered
                  ? 'Try a different search or folder.'
                  : 'Capture a thought before it disappears.',
            actions:
              state.view === 'trash'
                ? null
                : h(
                    'button',
                    { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => createNote() },
                    icon('plus'),
                    'New note'
                  ),
          })
        )
      );
      return;
    }

    const list = h('div');
    const pinned = state.notes.filter((note) => note.pinned);
    const rest = state.notes.filter((note) => !note.pinned);
    const addGroup = (label, items) => {
      if (!items.length) return;
      if (pinned.length && rest.length) list.appendChild(h('div', { class: 'notes-list__label' }, label));
      for (const note of items) list.appendChild(noteItem(note));
    };
    addGroup('Pinned', pinned);
    addGroup(state.view === 'trash' ? 'Deleted notes' : 'Notes', rest);
    fill(listScroll, list);
  }

  function noteItem(note) {
    const title = note.title || 'Untitled note';
    const item = h(
      'button',
      {
        class: `note-item ${state.note && state.note.id === note.id ? 'is-active' : ''}`,
        type: 'button',
        'data-note-id': note.id,
        'aria-label': `Open ${title}`,
        onclick: () => openNote(note.id),
      },
      h(
        'span',
        { class: 'note-item__top' },
        note.color && note.color !== 'default'
          ? h('span', {
              class: 'note-color-bar',
              style: { background: NOTE_COLORS[note.color] || NOTE_COLORS.default },
            })
          : null,
        h('span', { class: 'note-item__title' }, title),
        note.pinned ? h('span', { class: 'note-pin' }, icon('pin', 'icon')) : null,
        note.favorite ? h('span', { class: 'note-pin', style: { color: 'var(--warning)' } }, icon('star', 'icon')) : null
      )
    );
    const text = excerpt(note.content, 120);
    if (text) item.appendChild(h('span', { class: 'note-item__excerpt' }, text));
    item.appendChild(
      h(
        'span',
        { class: 'note-item__meta' },
        h('span', null, note.folder || 'General'),
        h('span', null, '·'),
        h('span', null, state.view === 'trash' ? `deleted ${relativeTime(note.deleted_at || note.updated_at)}` : relativeTime(note.updated_at)),
        note.tags && note.tags.length ? h('span', null, `· ${note.tags.length} tag${note.tags.length === 1 ? '' : 's'}`) : null
      )
    );
    return item;
  }

  function paintListActive() {
    for (const item of listScroll.querySelectorAll('[data-note-id]')) {
      item.classList.toggle('is-active', Boolean(state.note) && Number(item.dataset.noteId) === state.note.id);
    }
  }

  function refreshListItem(note) {
    const item = listScroll.querySelector(`[data-note-id="${note.id}"]`);
    if (!item) return;
    const title = item.querySelector('.note-item__title');
    if (title) title.textContent = note.title || 'Untitled note';
    const meta = item.querySelector('.note-item__meta');
    if (meta) {
      const spans = meta.querySelectorAll('span');
      if (spans[2]) spans[2].textContent = relativeTime(note.updated_at);
    }
  }

  /* ---------------------------------------------------------------- *
   * Save lifecycle
   * ---------------------------------------------------------------- */

  const scheduleSave = debounce(() => {
    saveNow();
  }, 700);

  function setSaveState(kind) {
    if (!refs.save) return;
    refs.save.classList.toggle('is-saving', kind === 'saving');
    refs.save.classList.toggle('is-error', kind === 'error');
    const label = refs.save.querySelector('[data-save-label]');
    if (!label) return;
    label.textContent =
      kind === 'saving'
        ? 'Saving…'
        : kind === 'unsaved'
          ? 'Unsaved changes'
          : kind === 'error'
            ? 'Save failed'
            : 'Saved';
  }

  function markDirty() {
    state.dirty = true;
    state.saveError = false;
    setSaveState('unsaved');
    scheduleSave();
  }

  async function saveNow() {
    if (!state.note || !state.dirty) {
      if (state.note && !state.saving) setSaveState('saved');
      return true;
    }
    scheduleSave.cancel();
    const note = state.note;
    const payload = notePayload(note);
    const shouldRefresh = state.refreshListAfterSave;
    state.refreshListAfterSave = false;
    state.dirty = false;
    state.saving = true;
    setSaveState('saving');
    try {
      const saved = await api.updateNote(note.id, payload);
      if (state.note && state.note.id === note.id) {
        state.note.updated_at = saved.updated_at;
        state.note.created_at = saved.created_at;
        if (refs.updated) refs.updated.textContent = `Edited ${relativeTime(saved.updated_at)}`;
      }
      state.saveError = false;
      setSaveState(state.dirty ? 'unsaved' : 'saved');
      refreshListItem({ ...note, updated_at: saved.updated_at });
      if (shouldRefresh) {
        paintSidebar();
        loadList();
      }
      if (state.dirty) scheduleSave();
      return true;
    } catch (err) {
      state.dirty = true;
      state.saveError = true;
      setSaveState('error');
      toastError(err, 'Could not save this note.');
      return false;
    } finally {
      state.saving = false;
    }
  }

  /* ---------------------------------------------------------------- *
   * Editor
   * ---------------------------------------------------------------- */

  function paintEditor() {
    refs = {};
    if (state.editorLoading) {
      fill(
        editor,
        h(
          'div',
          { class: 'stack', style: { padding: '24px' } },
          h('div', { class: 'skeleton skeleton--title' }),
          h('div', { class: 'skeleton skeleton--row', style: { height: '160px' } }),
          h('div', { class: 'skeleton skeleton--row', style: { height: '260px' } })
        )
      );
      return;
    }
    if (!state.note) {
      fill(
        editor,
        h(
          'div',
          { class: 'notes-empty' },
          emptyState({
            icon: 'file-text',
            title: 'Pick a note',
            text: 'Choose something on the left, or start a new page. Everything saves as you type.',
            actions: h(
              'div',
              { class: 'row', style: { justifyContent: 'center' } },
              h('button', { class: 'btn btn--sm', type: 'button', onclick: () => createFromTemplate() }, icon('sparkles'), 'Template'),
              h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => createNote() }, icon('plus'), 'New note')
            ),
          })
        )
      );
      return;
    }

    const note = state.note;
    shell.classList.toggle('is-editing', true);

    const backButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost notes-editor__back',
        type: 'button',
        'aria-label': 'Back to notes',
        onclick: () => closeEditor(),
      },
      icon('arrow-left')
    );

    const colorButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost',
        type: 'button',
        'aria-label': 'Note colour',
        title: 'Note colour',
        onclick: () => openColorMenu(colorButton),
      },
      note.color && note.color !== 'default'
        ? h('span', { class: 'note-color-bar', style: { width: '12px', height: '12px', background: NOTE_COLORS[note.color] } })
        : icon('tag')
    );

    const pinButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost',
        type: 'button',
        'aria-pressed': note.pinned ? 'true' : 'false',
        'aria-label': note.pinned ? 'Unpin note' : 'Pin note',
        title: note.pinned ? 'Unpin note' : 'Pin note',
        style: note.pinned ? { color: 'var(--accent)' } : null,
        onclick: () => {
          setPinned(!state.note.pinned);
        },
      },
      icon('pin')
    );
    const favoriteButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost',
        type: 'button',
        'aria-pressed': note.favorite ? 'true' : 'false',
        'aria-label': note.favorite ? 'Remove from favorites' : 'Add to favorites',
        title: note.favorite ? 'Remove from favorites' : 'Add to favorites',
        style: note.favorite ? { color: 'var(--warning)' } : null,
        onclick: () => setFavorite(!state.note.favorite),
      },
      icon('star')
    );
    const archiveButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost',
        type: 'button',
        'aria-label': note.archived ? 'Unarchive note' : 'Archive note',
        title: note.archived ? 'Unarchive note' : 'Archive note',
        onclick: () => setArchived(!state.note.archived),
      },
      icon('archive')
    );
    const moreButton = h(
      'button',
      {
        class: 'icon-btn icon-btn--ghost',
        type: 'button',
        'aria-label': 'More note actions',
        title: 'More actions',
        onclick: () => openNoteMenu(moreButton),
      },
      icon('more-horizontal')
    );

    const folderInput = h('input', {
      class: 'input notes-editor__folder',
      type: 'text',
      list: 'note-folders',
      maxlength: '60',
      value: note.folder || 'General',
      placeholder: 'Folder',
      'aria-label': 'Folder',
      onchange: () => {
        const value = folderInput.value.trim() || 'General';
        folderInput.value = value;
        if (value !== state.note.folder) {
          state.note.folder = value;
          state.refreshListAfterSave = true;
          markDirty();
        }
      },
    });

    const datalist = h(
      'datalist',
      { id: 'note-folders' },
      ...(store.notesMeta.folders || []).map((folder) => h('option', { value: folder }))
    );

    const head = h(
      'div',
      { class: 'notes-editor__head' },
      backButton,
      colorButton,
      pinButton,
      favoriteButton,
      archiveButton,
      h('span', { class: 'spacer' }),
      h(
        'div',
        { class: 'notes-editor__meta' },
        folderInput,
        moreButton
      )
    );

    const titleInput = h('input', {
      class: 'notes-editor__title',
      type: 'text',
      maxlength: '200',
      placeholder: 'Untitled note',
      value: note.title || '',
      'aria-label': 'Note title',
      oninput: () => {
        state.note.title = titleInput.value;
        markDirty();
      },
    });

    const titleRow = h('div', { class: 'notes-editor__title-row' }, titleInput);

    const tagsHost = h('span', { class: 'notes-editor__tags' });
    const tagInput = h('input', {
      class: 'notes-editor__tag-input',
      type: 'text',
      placeholder: 'Add tag',
      maxlength: '24',
      'aria-label': 'Add tag',
    });
    tagInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ',') {
        event.preventDefault();
        addTag(tagInput.value);
      } else if (event.key === 'Backspace' && !tagInput.value && state.note.tags.length) {
        event.preventDefault();
        removeTag(state.note.tags[state.note.tags.length - 1]);
      }
    });
    tagInput.addEventListener('blur', () => {
      if (tagInput.value.trim()) addTag(tagInput.value);
    });

    const updated = h('span', { class: 'notes-editor__updated' }, `Edited ${relativeTime(note.updated_at)}`);
    const sub = h(
      'div',
      { class: 'notes-editor__sub' },
      updated,
      h('span', null, '·'),
      tagsHost,
      tagInput
    );

    function paintTags() {
      const tags = state.note.tags || [];
      fill(
        tagsHost,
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
                onclick: () => removeTag(tag),
              },
              icon('x', 'icon icon--xs')
            )
          )
        )
      );
    }

    function addTag(raw) {
      const tag = String(raw || '').trim().replace(/^#/, '').slice(0, 24);
      tagInput.value = '';
      if (!tag || !state.note) return;
      if (state.note.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return;
      state.note.tags.push(tag);
      paintTags();
      state.refreshListAfterSave = true;
      markDirty();
    }

    function removeTag(tag) {
      if (!state.note) return;
      state.note.tags = state.note.tags.filter((item) => item !== tag);
      paintTags();
      state.refreshListAfterSave = true;
      markDirty();
    }

    paintTags();

    const content = h('textarea', {
      class: 'note-write',
      spellcheck: 'true',
      placeholder: 'Start writing. Markdown works — **bold**, - lists, [[links]] and checklists.',
      'aria-label': 'Note content',
      value: note.content || '',
    });

    const preview = h('div', { class: 'md note-preview', 'aria-label': 'Preview' });
    const editArea = h('div', { class: 'note-edit-area', 'data-mode': mode }, content, preview);

    const modeSwitch = (() => {
      const el = h('div', { class: 'segmented note-toolbar__mode', role: 'tablist', 'aria-label': 'Editor mode' });
      const buttons = [];
      const setValue = (next) => {
        mode = next;
        for (const button of buttons) {
          const active = button.dataset.value === next;
          button.setAttribute('aria-selected', active ? 'true' : 'false');
          button.tabIndex = active ? 0 : -1;
        }
        editArea.dataset.mode = next;
        try {
          localStorage.setItem(MODE_KEY, next);
        } catch {
          /* ignore */
        }
        if (next !== 'write') renderPreview();
      };
      for (const item of MODES) {
        const button = h(
          'button',
          {
            class: 'segmented__btn',
            type: 'button',
            role: 'tab',
            'data-value': item.value,
            'aria-selected': item.value === mode ? 'true' : 'false',
            tabindex: item.value === mode ? '0' : '-1',
            onclick: () => setValue(item.value),
          },
          item.label
        );
        buttons.push(button);
        el.appendChild(button);
      }
      el.setValue = setValue;
      return el;
    })();

    const toolbar = h(
      'div',
      { class: 'note-toolbar', role: 'toolbar', 'aria-label': 'Formatting' },
      toolbarButton('bold', 'Bold', () => surround('**', '**', 'bold text')),
      toolbarButton('italic', 'Italic', () => surround('*', '*', 'italic text')),
      toolbarButton('heading', 'Heading', () => prefixLines('## ')),
      toolbarButton('list', 'Bulleted list', () => prefixLines('- ')),
      toolbarButton('check-square', 'Checklist', () => prefixLines('- [ ] ')),
      h('span', { class: 'note-toolbar__sep' }),
      toolbarButton('quote', 'Quote', () => prefixLines('> ')),
      toolbarButton('code', 'Inline code', () => surround('`', '`', 'code')),
      toolbarButton('link', 'Link', () => insertLink()),
      toolbarButton('file-text', 'Wiki link', () => surround('[[', ']]', 'Note title')),
      h('span', { class: 'note-toolbar__sep' }),
      h(
        'button',
        {
          class: 'note-toolbar__btn',
          type: 'button',
          title: 'Table',
          'aria-label': 'Insert table',
          onclick: () =>
            insertText('\n| Column | Column |\n| --- | --- |\n|  |  |\n', { select: false }),
        },
        icon('columns', 'icon')
      ),
      h(
        'button',
        {
          class: 'note-toolbar__btn',
          type: 'button',
          title: 'Divider',
          'aria-label': 'Insert divider',
          onclick: () => insertText('\n---\n', { select: false }),
        },
        '—'
      ),
      modeSwitch
    );

    const words = h('span');
    const chars = h('span');
    const save = h(
      'span',
      { class: 'notes-editor__save is-saved' },
      h('span', { class: 'dot' }),
      h('span', { 'data-save-label': '' }, 'Saved')
    );
    const foot = h('div', { class: 'notes-editor__foot' }, words, h('span', null, '·'), chars, save);

    let banner = null;
    if (note.deleted_at) {
      banner = h(
        'div',
        { class: 'notes-trash-banner' },
        icon('trash', 'icon'),
        h('span', { style: { flex: '1' } }, 'This note is in the trash. Restore it to keep editing.'),
        h(
          'button',
          { class: 'btn btn--sm btn--primary', type: 'button', onclick: () => restoreNote(note.id) },
          icon('rotate-ccw'),
          'Restore'
        ),
        h(
          'button',
          { class: 'btn btn--sm btn--danger', type: 'button', onclick: () => deleteForever(note) },
          'Delete forever'
        )
      );
    }

    refs = { content, preview, titleInput, save, updated, words, chars, folderInput };
    fill(editor, banner, head, datalist, titleRow, sub, toolbar, editArea, foot);

    updateCounts();
    renderPreview();

    function updateCounts() {
      words.textContent = `${wordCount(content.value)} words`;
      chars.textContent = `${content.value.length} characters`;
    }

    function renderPreview() {
      if (!preview.isConnected) return;
      const html = renderMarkdown(content.value);
      preview.innerHTML = html;
      if (!html.trim()) {
        preview.innerHTML = '<p class="small muted" style="font-family:var(--font-sans)">Nothing to preview yet.</p>';
      }
    }

    const previewRefresh = debounce(renderPreview, 120);

    content.addEventListener('input', () => {
      state.note.content = content.value;
      updateCounts();
      previewRefresh();
      markDirty();
    });

    content.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        insertText('  ', { select: false });
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveNow();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b') {
        event.preventDefault();
        surround('**', '**', 'bold text');
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'i') {
        event.preventDefault();
        surround('*', '*', 'italic text');
      }
    });

    preview.addEventListener('click', (event) => {
      const link = event.target.closest('a.wiki-link');
      if (!link) return;
      event.preventDefault();
      openWikiLink(link.dataset.wiki || link.textContent || '');
    });

    preview.addEventListener('change', (event) => {
      const box = event.target.closest('input[type="checkbox"][data-line]');
      if (!box) return;
      const lineIndex = Number(box.dataset.line);
      const lines = content.value.split('\n');
      if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) return;
      const before = lines[lineIndex];
      const after = box.checked ? before.replace(/\[([ xX])\]/, '[x]') : before.replace(/\[([ xX])\]/i, '[ ]');
      if (after === before) return;
      lines[lineIndex] = after;
      content.value = lines.join('\n');
      state.note.content = content.value;
      updateCounts();
      renderPreview();
      markDirty();
    });

    function toolbarButton(iconName, label, action) {
      return h(
        'button',
        {
          class: 'note-toolbar__btn',
          type: 'button',
          title: label,
          'aria-label': label,
          onclick: (event) => {
            event.preventDefault();
            action();
          },
        },
        icon(iconName, 'icon')
      );
    }

    function insertText(text, { select = true } = {}) {
      const start = content.selectionStart;
      const end = content.selectionEnd;
      const value = content.value;
      content.value = value.slice(0, start) + text + value.slice(end);
      content.focus();
      content.selectionStart = select ? start : start + text.length;
      content.selectionEnd = select ? start + text.length : start + text.length;
      state.note.content = content.value;
      updateCounts();
      previewRefresh();
      markDirty();
    }

    function surround(prefix, suffix, placeholder) {
      const start = content.selectionStart;
      const end = content.selectionEnd;
      const value = content.value;
      const selected = value.slice(start, end) || placeholder;
      content.value = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
      content.focus();
      content.selectionStart = start + prefix.length;
      content.selectionEnd = start + prefix.length + selected.length;
      state.note.content = content.value;
      updateCounts();
      previewRefresh();
      markDirty();
    }

    function prefixLines(prefix) {
      const value = content.value;
      const start = content.selectionStart;
      const end = content.selectionEnd;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const nextBreak = value.indexOf('\n', end);
      const lineEnd = nextBreak === -1 ? value.length : nextBreak;
      const block = value.slice(lineStart, lineEnd) || '';
      const changed = block
        .split('\n')
        .map((line) => {
          if (line.startsWith(prefix)) return line.slice(prefix.length);
          return prefix + line.replace(/^(#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s+)/, '');
        })
        .join('\n');
      content.value = value.slice(0, lineStart) + changed + value.slice(lineEnd);
      content.focus();
      content.selectionStart = lineStart;
      content.selectionEnd = lineStart + changed.length;
      state.note.content = content.value;
      updateCounts();
      previewRefresh();
      markDirty();
    }

    function insertLink() {
      const start = content.selectionStart;
      const end = content.selectionEnd;
      const value = content.value;
      const selected = value.slice(start, end) || 'link text';
      const inserted = `[${selected}](https://)`;
      content.value = value.slice(0, start) + inserted + value.slice(end);
      content.focus();
      const urlStart = start + selected.length + 3;
      content.selectionStart = urlStart;
      content.selectionEnd = urlStart + 'https://'.length;
      state.note.content = content.value;
      updateCounts();
      previewRefresh();
      markDirty();
    }

    setSaveState(state.dirty ? 'unsaved' : 'saved');
    paintListActive();

    if (note.deleted_at) {
      content.readOnly = false;
    }

    if (state.focusTitle) {
      state.focusTitle = false;
      setTimeout(() => {
        titleInput.focus();
        titleInput.select();
      }, 40);
    }
  }

  function setPinned(next) {
    if (!state.note) return;
    state.note.pinned = next;
    state.refreshListAfterSave = true;
    markDirty();
    paintEditor();
  }

  function setFavorite(next) {
    if (!state.note) return;
    state.note.favorite = next;
    state.refreshListAfterSave = true;
    markDirty();
    paintEditor();
  }

  function openColorMenu(anchor) {
    if (!state.note) return;
    openMenu(
      anchor,
      [
        { label: 'Note colour', heading: true },
        ...Object.entries(COLOR_NAMES).map(([value, label]) => ({
          label,
          icon: value === 'default' ? 'file-text' : 'tag',
          hint: state.note.color === value ? 'Current' : '',
          onClick: () => {
            state.note.color = value;
            markDirty();
            paintEditor();
            paintList();
          },
        })),
      ],
      { label: 'Note colour' }
    );
  }

  function openNoteMenu(anchor) {
    if (!state.note) return;
    const note = state.note;
    openMenu(
      anchor,
      [
        { label: 'Note', heading: true },
        {
          icon: 'check-circle',
          label: 'Convert to task',
          onClick: () => convertToTask(note),
        },
        {
          icon: 'link',
          label: 'Copy link to note',
          onClick: () => copyLink(note),
        },
        {
          icon: note.archived ? 'rotate-ccw' : 'archive',
          label: note.archived ? 'Unarchive' : 'Archive',
          onClick: () => setArchived(!note.archived),
        },
        { separator: true },
        {
          icon: 'trash',
          label: note.deleted_at ? 'Delete forever' : 'Move to trash',
          danger: true,
          onClick: () => (note.deleted_at ? deleteForever(note) : trashNote(note)),
        },
      ],
      { align: 'end', label: 'Note actions' }
    );
  }

  async function convertToTask(note) {
    openTaskDialog({
      defaults: {
        title: note.title || 'Untitled note',
        description: excerpt(note.content, 600),
        note_id: note.id,
        tags: note.tags || [],
      },
      onSaved: () => {
        store.refresh();
        toast.success('Task created from note');
      },
    });
  }

  async function copyLink(note) {
    const link = `${location.origin}${location.pathname}${ctx.hrefFor('notes', { note: note.id })}`;
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied');
    } catch {
      try {
        const input = h('input', { value: link, style: { position: 'fixed', opacity: '0' } });
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
        toast.success('Link copied');
      } catch {
        toast.error('Could not copy the link.');
      }
    }
  }

  async function openWikiLink(title) {
    const clean = String(title || '').trim();
    if (!clean) return;
    try {
      const result = await api.notes({ q: clean, limit: 20, sort: 'updated' });
      const found = (result.items || []).find(
        (item) => String(item.title || '').trim().toLowerCase() === clean.toLowerCase()
      );
      if (found) {
        state.view = 'all';
        state.folder = '';
        paintSidebar();
        await loadList();
        await openNote(found.id);
        return;
      }
      const create = await confirmDialog({
        title: `Create “${clean}”?`,
        message: 'No note with that title exists yet. Create it and keep the link working?',
        confirmLabel: 'Create note',
      });
      if (create) {
        const note = await api.createNote({ title: clean, content: `# ${clean}\n\n`, folder: 'General' });
        await store.refresh();
        state.view = 'all';
        state.folder = '';
        paintSidebar();
        await loadList();
        await openNote(note.id);
      }
    } catch (err) {
      toastError(err);
    }
  }

  /* ---------------------------------------------------------------- *
   * Loading notes
   * ---------------------------------------------------------------- */

  async function loadList() {
    const token = ++state.listRequest;
    state.loading = true;
    state.listError = null;
    paintList();
    try {
      const result = await api.notes({
        view: state.view,
        folder: state.folder || undefined,
        q: state.q || undefined,
        sort: state.sort,
        limit: 500,
      });
      if (token !== state.listRequest) return;
      state.notes = result.items || [];
      state.total = Number(result.total) || state.notes.length;
    } catch (err) {
      if (token !== state.listRequest) return;
      state.notes = [];
      state.listError = err.message || 'Please try again.';
    } finally {
      if (token === state.listRequest) {
        state.loading = false;
        paintList();
        paintSidebar();
        paintSubtitle();
      }
    }
  }

  async function openNote(id, { focusTitle = false } = {}) {
    if (state.note && state.note.id === Number(id) && !state.editorLoading) {
      shell.classList.add('is-editing');
      return;
    }
    if (state.note && (state.dirty || state.saving)) {
      const ok = await saveNow();
      if (!ok && state.saveError) {
        toast.error('Save the current note before switching.');
        return;
      }
    }
    state.editorLoading = true;
    const previous = state.note;
    paintEditor();
    try {
      const note = await api.note(id);
      state.note = note;
      state.dirty = false;
      state.saveError = false;
      state.focusTitle = focusTitle;
      state.editorLoading = false;
      paintEditor();
      paintListActive();
      syncHash();
      shell.classList.add('is-editing');
    } catch (err) {
      state.editorLoading = false;
      state.note = previous;
      paintEditor();
      toastError(err, 'That note could not be opened.');
      syncHash();
    }
  }

  async function closeEditor() {
    if (state.note && (state.dirty || state.saving)) {
      const ok = await saveNow();
      if (!ok) return;
    }
    state.note = null;
    state.editorLoading = false;
    state.dirty = false;
    shell.classList.remove('is-editing');
    paintEditor();
    paintListActive();
    syncHash();
  }

  /* ---------------------------------------------------------------- *
   * Creating and mutating notes
   * ---------------------------------------------------------------- */

  async function createNote(seed = {}) {
    if (state.note && (state.dirty || state.saving)) {
      const ok = await saveNow();
      if (!ok) return;
    }
    try {
      const note = await api.createNote({
        title: seed.title || '',
        content: seed.content || '',
        folder: seed.folder || 'General',
        tags: seed.tags || [],
        color: seed.color || 'default',
      });
      await store.refresh();
      state.view = 'all';
      state.folder = '';
      state.q = '';
      searchInput.value = '';
      state.sort = SORTESafe(state.sort);
      sortSelect.value = state.sort;
      paintSidebar();
      await loadList();
      await openNote(note.id, { focusTitle: !seed.content });
      syncHash();
    } catch (err) {
      toastError(err, 'Could not create a note.');
    }
  }

  function SORTESafe(value) {
    return SORTS.some((sort) => sort.value === value) ? value : 'updated';
  }

  async function createFromTemplate() {
    const template = await openTemplateDialog();
    if (!template) return;
    if (template.id === 'blank') {
      await createNote();
    } else {
      await createNote(template);
    }
  }

  async function setArchived(next) {
    if (!state.note) return;
    const note = state.note;
    if (state.dirty || state.saving) {
      const ok = await saveNow();
      if (!ok) return;
    }
    try {
      const updated = await api.updateNote(note.id, notePayload(note, { archived: next }));
      await store.refresh();
      toast.success(next ? 'Note archived' : 'Note moved back');
      state.note = null;
      state.dirty = false;
      shell.classList.remove('is-editing');
      paintEditor();
      paintSidebar();
      await loadList();
      if (!next && state.view !== 'archive') {
        await openNote(updated.id);
      } else {
        syncHash();
      }
    } catch (err) {
      toastError(err);
    }
  }

  async function trashNote(note = state.note) {
    if (!note) return;
    const ok = await confirmDialog({
      title: 'Move this note to trash?',
      message: `“${note.title || 'Untitled note'}” can be restored later from the trash.`,
      confirmLabel: 'Move to trash',
      danger: true,
    });
    if (!ok) return;
    if (state.note && state.note.id === note.id && (state.dirty || state.saving)) {
      const saved = await saveNow();
      if (!saved) return;
    }
    try {
      await api.delete(`/api/notes/${note.id}`);
      await store.refresh();
      toast.undo('Note moved to trash', async () => {
        try {
          await api.post(`/api/notes/${note.id}/restore`);
          await store.refresh();
          toast.success('Note restored');
          state.view = 'all';
          paintSidebar();
          await loadList();
          await openNote(note.id);
        } catch (err) {
          toastError(err);
        }
      });
      if (state.note && state.note.id === note.id) {
        state.note = null;
        state.dirty = false;
        shell.classList.remove('is-editing');
        paintEditor();
      }
      paintSidebar();
      await loadList();
      syncHash();
    } catch (err) {
      toastError(err);
    }
  }

  async function restoreNote(id) {
    try {
      const note = await api.post(`/api/notes/${id}/restore`);
      await store.refresh();
      toast.success('Note restored');
      state.view = 'all';
      state.folder = '';
      state.note = null;
      state.dirty = false;
      paintSidebar();
      await loadList();
      await openNote(note.id);
    } catch (err) {
      toastError(err);
    }
  }

  async function deleteForever(note) {
    const ok = await confirmDialog({
      title: 'Delete this note forever?',
      message: `“${note.title || 'Untitled note'}” will be permanently removed. This cannot be undone.`,
      confirmLabel: 'Delete forever',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/api/notes/${note.id}?permanent=1`);
      await store.refresh();
      toast.success('Note deleted permanently');
      if (state.note && state.note.id === note.id) {
        state.note = null;
        state.dirty = false;
        shell.classList.remove('is-editing');
        paintEditor();
      }
      paintSidebar();
      await loadList();
      syncHash();
    } catch (err) {
      toastError(err);
    }
  }

  async function emptyTrash() {
    const ok = await confirmDialog({
      title: 'Empty the whole trash?',
      message: 'Every note in the trash will be permanently deleted. This cannot be undone.',
      confirmLabel: 'Empty trash',
      danger: true,
    });
    if (!ok) return;
    try {
      const result = await api.delete('/api/notes/trash');
      await store.refresh();
      toast.success(`${result.deleted || 0} note${result.deleted === 1 ? '' : 's'} deleted`);
      if (state.note && state.note.deleted_at) {
        state.note = null;
        shell.classList.remove('is-editing');
        paintEditor();
      }
      paintSidebar();
      await loadList();
      syncHash();
    } catch (err) {
      toastError(err);
    }
  }

  /* ---------------------------------------------------------------- *
   * Search, sort, keyboard
   * ---------------------------------------------------------------- */

  const runSearch = debounce(() => {
    state.q = searchInput.value.trim();
    loadList();
    syncHash();
  }, 220);

  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      searchInput.value = '';
      runSearch.cancel();
      state.q = '';
      loadList();
      syncHash();
    }
  });
  sortSelect.addEventListener('change', () => {
    state.sort = sortSelect.value;
    loadList();
    syncHash();
  });

  const onBeforeUnload = (event) => {
    if (state.dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', onBeforeUnload);

  const onVisibility = () => {
    if (document.visibilityState === 'hidden' && state.dirty) saveNow();
  };
  document.addEventListener('visibilitychange', onVisibility);

  /* ---------------------------------------------------------------- *
   * Boot
   * ---------------------------------------------------------------- */

  paintSidebar();
  await loadList();

  const noteId = Number(ctx.query.get('note'));
  if (noteId) {
    await openNote(noteId);
  } else if (window.innerWidth > 760 && state.notes.length && state.view !== 'trash') {
    await openNote(state.notes[0].id);
  } else {
    paintEditor();
    paintListActive();
    syncHash();
  }

  return () => {
    runSearch.cancel();
    scheduleSave.cancel();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('beforeunload', onBeforeUnload);
    if (state.dirty) saveNow();
  };
}
