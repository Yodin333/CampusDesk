import { h, fill } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { api, downloadFile } from '../lib/api.js';
import { store } from '../lib/store.js';
import { toast, toastError } from '../lib/toast.js';
import { openModal } from '../lib/modal.js';
import { money, initials, relativeTime, formatDate } from '../lib/format.js';

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const THEMES = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
];

const NOTES_SORTS = [
  { value: 'updated', label: 'Last edited' },
  { value: 'created', label: 'Date created' },
  { value: 'title', label: 'Title' },
];

const ACTIVITY_ICONS = {
  task: 'check-circle',
  note: 'file-text',
  finance: 'wallet',
};

function settingsSection(title, subtitle, ...body) {
  return h(
    'section',
    { class: 'card settings-section' },
    h(
      'header',
      { class: 'settings-section__head' },
      h('h2', { class: 'settings-section__title' }, title),
      subtitle ? h('p', { class: 'settings-section__sub' }, subtitle) : null
    ),
    h('div', { class: 'settings-section__body' }, ...body)
  );
}

function settingRow(title, hint, control) {
  return h(
    'div',
    { class: 'setting-row' },
    h(
      'div',
      { class: 'setting-row__text' },
      h('span', { class: 'setting-row__title' }, title),
      hint ? h('span', { class: 'setting-row__hint' }, hint) : null
    ),
    h('div', { class: 'setting-row__control' }, control)
  );
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function applyProfile(name) {
  const label = document.getElementById('profile-name');
  if (label) label.textContent = name || 'Personal space';
  const avatar = document.getElementById('profile-avatar');
  if (avatar) avatar.textContent = initials(name, 'C');
}

function syncThemeIcons() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const top = document.getElementById('theme-toggle-top');
  if (top) top.replaceChildren(icon(dark ? 'sun' : 'moon'));
  const host = document.querySelector('#theme-toggle .theme-btn__icon');
  if (host) host.replaceChildren(icon(dark ? 'sun' : 'moon'));
}

export async function render(container, ctx) {
  const settings = () => store.settings || {};
  const state = {
    backups: { loading: true, items: [], error: null },
    activity: { loading: true, items: [], error: null },
  };

  const view = h('div', { class: 'view' });
  container.replaceChildren(view);

  const header = h(
    'div',
    { class: 'view__header' },
    h(
      'div',
      { class: 'view__heading' },
      h('h2', { class: 'view__title' }, 'Settings'),
      h('p', { class: 'view__sub' }, 'This workspace lives on your machine. You decide how it looks and where it is kept.')
    ),
    h(
      'div',
      { class: 'view__actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ctx.showShortcuts() },
        icon('command'),
        'Keyboard shortcuts'
      )
    )
  );

  const layout = h('div', { class: 'settings-layout' });
  const mainCol = h('div', { class: 'settings-col' });
  const sideCol = h('div', { class: 'settings-col' });
  layout.append(mainCol, sideCol);
  view.append(header, layout);

  /* ---------------------------------------------------------------- *
   * Saving settings
   * ---------------------------------------------------------------- */

  async function commit(patch, { control = null, previous = null, message = 'Preferences saved' } = {}) {
    try {
      await store.saveSettings(patch);
      toast.success(message);
      return true;
    } catch (err) {
      if (control) {
        if (control.type === 'checkbox') control.checked = Boolean(previous);
        else if (previous !== null && previous !== undefined) control.value = String(previous);
      }
      toastError(err, 'That setting could not be saved.');
      return false;
    }
  }

  /* ---------------------------------------------------------------- *
   * Profile
   * ---------------------------------------------------------------- */

  const profileInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '60',
    autocomplete: 'off',
    placeholder: 'Your name',
    value: settings().profile_name || '',
    'aria-label': 'Display name',
  });

  async function saveProfile() {
    const value = profileInput.value.trim();
    const previous = settings().profile_name || '';
    profileInput.value = value;
    if (value === previous) return;
    if (await commit({ profile_name: value }, { control: profileInput, previous })) {
      applyProfile(value);
      ctx.setTitle('Settings', 'Workspace');
    }
  }

  profileInput.addEventListener('blur', saveProfile);
  profileInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      profileInput.blur();
    }
  });

  const profilePreview = h(
    'div',
    { class: 'row', style: { gap: '10px' } },
    h(
      'span',
      {
        class: 'avatar',
        style: { width: '38px', height: '38px', fontSize: '13px' },
        'aria-hidden': 'true',
      },
      initials(settings().profile_name, 'C')
    ),
    h(
      'span',
      { class: 'stack', style: { gap: '1px' } },
      h('span', { style: { fontSize: '12.5px', fontWeight: '600' } }, settings().profile_name || 'Personal space'),
      h('span', { class: 'small muted' }, 'Shown in the sidebar and greeting.')
    )
  );
  profileInput.addEventListener('input', () => {
    const avatar = profilePreview.querySelector('.avatar');
    const title = profilePreview.querySelector('.stack span');
    if (avatar) avatar.textContent = initials(profileInput.value, 'C');
    if (title) title.textContent = profileInput.value.trim() || 'Personal space';
  });

  mainCol.appendChild(
    settingsSection(
      'Profile',
      'A small personal touch — nothing is sent anywhere.',
      profilePreview,
      settingRow('Display name', 'Used on the welcome header and the sidebar chip.', profileInput)
    )
  );

  /* ---------------------------------------------------------------- *
   * Appearance
   * ---------------------------------------------------------------- */

  const themeChoices = h('div', { class: 'theme-choices', role: 'group', 'aria-label': 'Theme' });
  const themeButtons = [];

  async function chooseTheme(value) {
    const previous = settings().theme || 'system';
    if (value === previous) return;
    for (const button of themeButtons) {
      button.setAttribute('aria-pressed', button.dataset.themeChoice === value ? 'true' : 'false');
    }
    const ok = await commit({ theme: value }, { message: `Theme set to ${value === 'system' ? 'system' : value}` });
    if (!ok) {
      for (const button of themeButtons) {
        button.setAttribute('aria-pressed', button.dataset.themeChoice === previous ? 'true' : 'false');
      }
      return;
    }
    syncThemeIcons();
  }

  for (const theme of THEMES) {
    const active = (settings().theme || 'system') === theme.value;
    const button = h(
      'button',
      {
        class: 'theme-choice',
        type: 'button',
        'data-theme-choice': theme.value,
        'aria-pressed': active ? 'true' : 'false',
        'aria-label': `${theme.label} theme`,
        onclick: () => chooseTheme(theme.value),
      },
      h('span', { class: 'theme-choice__preview', 'aria-hidden': 'true' }),
      h('span', null, theme.label)
    );
    themeButtons.push(button);
    themeChoices.appendChild(button);
  }

  const notesSort = h(
    'select',
    {
      class: 'select',
      'aria-label': 'Default note sort',
      onchange: () => {
        const previous = settings().notes_sort || 'updated';
        commit({ notes_sort: notesSort.value }, { control: notesSort, previous });
      },
    },
    ...NOTES_SORTS.map((sort) =>
      h('option', { value: sort.value, selected: (settings().notes_sort || 'updated') === sort.value }, sort.label)
    )
  );

  mainCol.appendChild(
    settingsSection(
      'Appearance',
      'Tune the light, the spacing and how lists greet you.',
      settingRow('Theme', 'Follow your system or pick a side.', themeChoices),
      settingRow('Default note order', 'New note lists start with this order.', notesSort)
    )
  );

  /* ---------------------------------------------------------------- *
   * Money and dates
   * ---------------------------------------------------------------- */

  const codeInput = h('input', {
    class: 'input input--short',
    type: 'text',
    maxlength: '3',
    spellcheck: 'false',
    autocapitalize: 'characters',
    placeholder: 'NPR',
    value: settings().currency_code || 'NPR',
    'aria-label': 'Currency code',
  });
  const symbolInput = h('input', {
    class: 'input input--short',
    type: 'text',
    maxlength: '6',
    placeholder: 'Rs',
    value: settings().currency_symbol || 'Rs',
    'aria-label': 'Currency symbol',
  });
  const localeInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '10',
    spellcheck: 'false',
    placeholder: 'en-IN',
    value: settings().currency_locale || 'en-IN',
    'aria-label': 'Number locale',
  });
  const weekStart = h(
    'select',
    {
      class: 'select',
      'aria-label': 'First day of the week',
      onchange: () => {
        const previous = settings().week_start || '1';
        commit({ week_start: weekStart.value }, { control: weekStart, previous });
      },
    },
    ...WEEKDAYS.map((day, index) =>
      h('option', { value: String(index), selected: String(settings().week_start ?? '1') === String(index) }, day)
    )
  );

  const moneyPreview = h('p', { class: 'small muted', style: { margin: '0' } });

  function paintMoneyPreview() {
    const sample = money(1234.5);
    moneyPreview.textContent = `Example: ${sample} · ${new Intl.NumberFormat(undefined, { dateStyle: 'medium' }).format(new Date())}`;
  }

  async function saveCurrency(control, key, transform, { label }) {
    const previous = settings()[key] || '';
    let value = control.value.trim();
    if (transform) value = transform(value);
    control.value = value;
    if (value === previous) return;
    if (await commit({ [key]: value }, { control, previous, message: `${label} updated` })) {
      paintMoneyPreview();
    }
  }

  codeInput.addEventListener('change', () => {
    const value = codeInput.value.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(value)) {
      codeInput.value = settings().currency_code || 'NPR';
      toast.error('Use a three-letter currency code, like NPR or USD.');
      return;
    }
    saveCurrency(codeInput, 'currency_code', (v) => v.toUpperCase(), { label: 'Currency code' });
  });

  symbolInput.addEventListener('change', () => {
    if (!symbolInput.value.trim()) {
      symbolInput.value = settings().currency_symbol || 'Rs';
      toast.error('The currency symbol cannot be empty.');
      return;
    }
    saveCurrency(symbolInput, 'currency_symbol', null, { label: 'Currency symbol' });
  });

  localeInput.addEventListener('change', () => {
    if (!/^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(localeInput.value.trim())) {
      localeInput.value = settings().currency_locale || 'en-IN';
      toast.error('Use a locale like en-IN or en-US.');
      return;
    }
    saveCurrency(localeInput, 'currency_locale', null, { label: 'Locale' });
  });

  paintMoneyPreview();

  mainCol.appendChild(
    settingsSection(
      'Money & dates',
      'Amounts stay in your currency; dates follow the first day of your week.',
      settingRow(
        'Currency',
        'A three-letter code and the symbol shown before amounts.',
        h('span', { class: 'row', style: { gap: '6px' } }, codeInput, symbolInput)
      ),
      settingRow(
        'Number format',
        'Locale used for thousands separators and decimals.',
        h('span', { class: 'row', style: { gap: '6px' } }, localeInput, moneyPreview)
      ),
      settingRow('Week starts on', 'Used by the calendar and weekly review.', weekStart)
    )
  );

  /* ---------------------------------------------------------------- *
   * Workspace defaults
   * ---------------------------------------------------------------- */

  const taskListInput = h('input', {
    class: 'input',
    type: 'text',
    maxlength: '60',
    placeholder: 'General',
    value: settings().task_list || 'General',
    'aria-label': 'Default task list',
  });

  taskListInput.addEventListener('change', () => {
    const value = taskListInput.value.trim() || 'General';
    taskListInput.value = value;
    const previous = settings().task_list || 'General';
    if (value === previous) return;
    commit({ task_list: value }, { control: taskListInput, previous });
  });

  mainCol.appendChild(
    settingsSection(
      'Workspace defaults',
      'Small conveniences for the things you create most.',
      settingRow('Default task list', 'New tasks start in this list unless you change it.', taskListInput)
    )
  );

  /* ---------------------------------------------------------------- *
   * Data and backups
   * ---------------------------------------------------------------- */

  const exportButton = h(
    'button',
    { class: 'btn', type: 'button', onclick: () => exportBackup() },
    icon('download'),
    'Download backup'
  );
  const restoreButton = h(
    'button',
    { class: 'btn', type: 'button', onclick: () => openRestore() },
    icon('upload'),
    'Restore'
  );
  const snapshotButton = h(
    'button',
    { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => createSnapshot() },
    icon('refresh'),
    'Snapshot now'
  );

  const backupList = h('div', { class: 'stack', style: { gap: '2px' } });

  async function exportBackup() {
    exportButton.disabled = true;
    try {
      const name = await downloadFile('/api/backup', 'campusdesk-backup.json');
      toast.success(`Backup downloaded${name ? ` as ${name}` : ''}`);
    } catch (err) {
      toastError(err, 'Could not create a backup.');
    } finally {
      exportButton.disabled = false;
    }
  }

  async function loadBackups() {
    state.backups.loading = true;
    paintBackups();
    try {
      const result = await api.get('/api/backups');
      state.backups.items = result.items || [];
      state.backups.error = null;
    } catch (err) {
      state.backups.items = [];
      state.backups.error = err.message || 'Please try again.';
    } finally {
      state.backups.loading = false;
      paintBackups();
    }
  }

  function paintBackups() {
    if (state.backups.loading) {
      fill(
        backupList,
        h('div', { class: 'skeleton skeleton--row', style: { height: '34px' } }),
        h('div', { class: 'skeleton skeleton--row', style: { height: '34px' } })
      );
      return;
    }
    if (state.backups.error) {
      fill(
        backupList,
        h(
          'button',
          { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => loadBackups() },
          icon('refresh'),
          'Reload snapshots'
        ),
        h('p', { class: 'small muted', style: { margin: '0' } }, state.backups.error)
      );
      return;
    }
    if (!state.backups.items.length) {
      fill(backupList, h('p', { class: 'small muted', style: { margin: '0' } }, 'No snapshots on disk yet. One is written at every start.'));
      return;
    }
    fill(
      backupList,
      ...state.backups.items.slice(0, 8).map((file) =>
        h(
          'div',
          { class: 'row', style: { justifyContent: 'space-between', gap: '8px', padding: '4px 0' } },
          h(
            'span',
            { class: 'stack', style: { gap: '0' } },
            h('span', { style: { fontSize: '11.5px', fontWeight: '550' } }, file.name),
            h(
              'span',
              { class: 'small muted' },
              `${formatBytes(file.size)} · ${formatDate(String(file.created_at).slice(0, 10), { withWeekday: false })}`
            )
          ),
          h(
            'button',
            {
              class: 'icon-btn icon-btn--ghost',
              type: 'button',
              'aria-label': `Download ${file.name}`,
              title: 'Download snapshot',
              onclick: () => downloadSnapshot(file),
            },
            icon('download')
          )
        )
      )
    );
  }

  async function downloadSnapshot(file) {
    try {
      await downloadFile(`/api/backups/${encodeURIComponent(file.name)}`, file.name);
      toast.success('Snapshot downloaded');
    } catch (err) {
      toastError(err, 'Could not download that snapshot.');
    }
  }

  async function createSnapshot() {
    snapshotButton.disabled = true;
    try {
      const result = await api.post('/api/backups');
      toast.success(`Snapshot saved${result && result.name ? ` as ${result.name}` : ''}`);
      await loadBackups();
    } catch (err) {
      toastError(err, 'Could not write a snapshot.');
    } finally {
      snapshotButton.disabled = false;
    }
  }

  function openRestore() {
    let file = null;
    const fileInfo = h('p', { class: 'field__hint' }, 'Choose the JSON backup you exported from CampusDesk.');
    const fileInput = h('input', {
      class: 'input',
      type: 'file',
      accept: '.json,application/json',
      onchange: () => {
        file = fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;
        fileInfo.textContent = file
          ? `${file.name} · ${formatBytes(file.size)} · selected`
          : 'Choose the JSON backup you exported from CampusDesk.';
        updateReady();
      },
    });
    const confirmInput = h('input', {
      class: 'input',
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'RESTORE',
      'aria-label': 'Type RESTORE to confirm',
      oninput: () => updateReady(),
    });
    const errorLine = h('p', { class: 'field__error', hidden: true });

    const restoreAction = h(
      'button',
      {
        class: 'btn btn--danger',
        type: 'button',
        disabled: true,
        onclick: () => runRestore(),
      },
      'Replace all data'
    );

    function updateReady() {
      restoreAction.disabled = !file || confirmInput.value.trim() !== 'RESTORE';
    }

    const body = h(
      'div',
      { class: 'stack', style: { gap: '14px' } },
      h(
        'div',
        { class: 'notes-trash-banner', style: { borderRadius: 'var(--radius)', border: '1px solid var(--line)' } },
        icon('alert-triangle', 'icon'),
        h('span', null, 'Restoring replaces every task, note and transaction in this workspace.')
      ),
      h('div', { class: 'field' }, h('label', null, 'Backup file'), fileInput, fileInfo),
      h(
        'div',
        { class: 'field' },
        h('label', null, 'Type RESTORE to confirm'),
        confirmInput,
        h('p', { class: 'field__hint' }, 'A safety snapshot of the current data is written before anything changes.')
      ),
      errorLine
    );

    const modal = openModal({
      title: 'Restore from backup',
      subtitle: 'Bring back a workspace from a JSON export.',
      size: 'sm',
      body,
      footer: [
        h('button', { class: 'btn', type: 'button', 'data-keep-enabled': 'true', onclick: () => modal.close() }, 'Cancel'),
        restoreAction,
      ],
    });

    async function runRestore() {
      if (!file) return;
      errorLine.hidden = true;
      let parsed = null;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        errorLine.textContent = 'That file is not valid JSON. Pick a CampusDesk backup file.';
        errorLine.hidden = false;
        return;
      }
      if (!parsed || parsed.version !== 1 || !parsed.tables) {
        errorLine.textContent = 'This is not a CampusDesk backup (version 1).';
        errorLine.hidden = false;
        return;
      }
      modal.setBusy(true, 'Restoring…');
      restoreAction.disabled = true;
      try {
        const result = await api.restore(parsed);
        modal.close();
        toast.success(`Backup restored${result && result.safety_backup ? ' — the previous data was saved first' : ''}`);
        await store.refresh();
        ctx.navigate('#/settings');
      } catch (err) {
        modal.setBusy(false);
        updateReady();
        toastError(err, 'Restore failed. Your current data is unchanged.');
      }
    }
  }

  sideCol.appendChild(
    settingsSection(
      'Data & backups',
      'Everything is stored locally in SQLite. Exports are plain, portable JSON.',
      h('div', { class: 'row', style: { gap: '8px' } }, exportButton, restoreButton),
      h(
        'div',
        { class: 'stack', style: { gap: '6px' } },
        h(
          'div',
          { class: 'row', style: { justifyContent: 'space-between' } },
          h('span', { class: 'setting-row__title' }, 'On-disk snapshots'),
          snapshotButton
        ),
        backupList
      )
    )
  );

  /* ---------------------------------------------------------------- *
   * Activity
   * ---------------------------------------------------------------- */

  const activityBody = h('div', { class: 'activity-list' });
  const activityCard = settingsSection(
    'Recent activity',
    'A quiet log of what changed, newest first.',
    activityBody
  );
  const activityFoot = h('div', { class: 'row', style: { justifyContent: 'flex-end' } });
  activityCard.querySelector('.settings-section__body').appendChild(activityFoot);
  sideCol.appendChild(activityCard);

  async function loadActivity() {
    state.activity.loading = true;
    paintActivity();
    try {
      const result = await api.activity(20);
      state.activity.items = result.items || [];
      state.activity.error = null;
    } catch (err) {
      state.activity.items = [];
      state.activity.error = err.message || 'Please try again.';
    } finally {
      state.activity.loading = false;
      paintActivity();
    }
  }

  function paintActivity() {
    if (state.activity.loading) {
      fill(activityBody, h('div', { class: 'skeleton skeleton--row', style: { height: '140px' } }));
      activityFoot.replaceChildren();
      return;
    }
    if (state.activity.error) {
      fill(
        activityBody,
        h('p', { class: 'small muted', style: { margin: '0' } }, state.activity.error),
        h(
          'button',
          { class: 'btn btn--ghost btn--sm', type: 'button', style: { justifySelf: 'start' }, onclick: () => loadActivity() },
          icon('refresh'),
          'Try again'
        )
      );
      activityFoot.replaceChildren();
      return;
    }
    if (!state.activity.items.length) {
      fill(activityBody, h('p', { class: 'small muted', style: { margin: '0' } }, 'Nothing logged yet. Changes appear here as you work.'));
      activityFoot.replaceChildren();
      return;
    }
    fill(
      activityBody,
      ...state.activity.items.map((item) =>
        h(
          'div',
          { class: 'activity-row' },
          h('span', { class: 'activity-row__icon' }, icon(ACTIVITY_ICONS[item.entity] || 'clock', 'icon')),
          h(
            'span',
            { class: 'activity-row__main' },
            h('span', { class: 'activity-row__text' }, item.summary || item.action),
            h('span', { class: 'activity-row__time' }, `${relativeTime(item.created_at)} · ${item.action.replace(/_/g, ' ')}`)
          )
        )
      )
    );
    activityFoot.replaceChildren(
      h(
        'button',
        { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => loadActivity() },
        icon('refresh'),
        'Refresh'
      )
    );
  }

  /* ---------------------------------------------------------------- *
   * About
   * ---------------------------------------------------------------- */

  const counts = store.counts || {};
  const version = (store.meta && store.meta.app && store.meta.app.version) || '2.0.0';

  sideCol.appendChild(
    settingsSection(
      'About this workspace',
      'CampusDesk is a single-user, offline-first app.',
      h(
        'div',
        { class: 'stack', style: { gap: '8px' } },
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', { class: 'setting-row__title' }, 'Version'), h('span', { class: 'small muted' }, version)),
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', { class: 'setting-row__title' }, 'Tasks'), h('span', { class: 'small muted' }, String(counts.tasks || 0))),
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', { class: 'setting-row__title' }, 'Notes'), h('span', { class: 'small muted' }, String(counts.notes || 0))),
        h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('span', { class: 'setting-row__title' }, 'Transactions'), h('span', { class: 'small muted' }, String(counts.transactions || 0)))
      ),
      h(
        'p',
        { class: 'small muted', style: { margin: '0' } },
        'The server only listens on 127.0.0.1, so there is no account to sign into. Keep backups somewhere safe — they are your recovery plan.'
      )
    )
  );

  /* ---------------------------------------------------------------- *
   * Boot
   * ---------------------------------------------------------------- */

  loadBackups();
  loadActivity();

  return () => {};
}
