import { api } from './api.js';
import { configureFormat, setToday } from './format.js';

/**
 * A tiny observable store for global state (settings, counters, enums).
 * Views own their own local state; this only holds what the shell and several
 * modules genuinely share.
 */

const state = {
  meta: null,
  settings: {},
  today: '',
  loading: true,
  error: null,
  ready: false,
};

const listeners = new Set();
const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function emit(reason = 'change') {
  for (const listener of listeners) {
    try {
      listener(state, reason);
    } catch (err) {
      console.error('store listener failed', err);
    }
  }
}

export function resolvedTheme(pref = state.settings.theme || 'system') {
  if (pref === 'light' || pref === 'dark') return pref;
  return media && media.matches ? 'dark' : 'light';
}

export function applyTheme(pref = state.settings.theme || 'system') {
  const theme = resolvedTheme(pref);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePreference = pref;
  try {
    localStorage.setItem('campusdesk:theme', pref);
  } catch {
    /* private mode */
  }
  const label = document.getElementById('theme-label');
  if (label) label.textContent = pref === 'system' ? `System (${theme})` : theme === 'dark' ? 'Dark' : 'Light';
  const toggle = document.getElementById('theme-toggle');
  if (toggle) toggle.setAttribute('aria-label', `Theme: ${pref}. Click to switch.`);
  return theme;
}

if (media) {
  const onChange = () => {
    if ((state.settings.theme || 'system') === 'system') {
      applyTheme('system');
      emit('theme');
    }
  };
  if (media.addEventListener) media.addEventListener('change', onChange);
  else if (media.addListener) media.addListener(onChange);
}

function syncFromMeta(meta) {
  state.meta = meta;
  state.settings = meta.settings || {};
  state.today = meta.today;
  state.error = null;
  state.ready = true;
  state.loading = false;
  configureFormat(state.settings, state.today);
  setToday(state.today);
  applyTheme(state.settings.theme || 'system');
}

export const store = {
  get state() {
    return state;
  },
  get meta() {
    return state.meta;
  },
  get settings() {
    return state.settings;
  },
  get today() {
    return state.today;
  },
  get enums() {
    return (state.meta && state.meta.enums) || {};
  },
  get counts() {
    return (state.meta && state.meta.counts) || { tasks: 0, notes: 0, transactions: 0 };
  },
  get tasksMeta() {
    return (state.meta && state.meta.tasks) || { lists: [], tags: [], counts: {} };
  },
  get notesMeta() {
    return (state.meta && state.meta.notes) || { folders: [], tags: [], counts: {} };
  },
  get financeMeta() {
    return (state.meta && state.meta.finance) || { categories: [], methods: [], counts: {} };
  },

  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  async load() {
    state.loading = true;
    emit('loading');
    try {
      syncFromMeta(await api.meta());
      emit('ready');
      return state.meta;
    } catch (err) {
      state.loading = false;
      state.error = err;
      emit('error');
      throw err;
    }
  },

  async refresh() {
    try {
      const meta = await api.meta();
      syncFromMeta(meta);
      emit('refresh');
      return meta;
    } catch (err) {
      console.error('Could not refresh workspace data', err);
      return null;
    }
  },

  /** Merge a patch into settings, persist it and re-apply formatting. */
  async saveSettings(patch) {
    const updated = await api.saveSettings(patch);
    state.settings = updated;
    state.meta = { ...(state.meta || {}), settings: updated };
    configureFormat(updated, state.today);
    if (patch.theme !== undefined) applyTheme(updated.theme);
    emit('settings');
    return updated;
  },

  async setTheme(pref) {
    state.settings = { ...state.settings, theme: pref };
    if (state.meta) state.meta = { ...state.meta, settings: state.settings };
    applyTheme(pref);
    emit('theme');
    try {
      await api.saveSettings({ theme: pref });
    } catch (err) {
      console.error('Could not save theme preference', err);
    }
  },

  async toggleTheme() {
    const next = resolvedTheme() === 'dark' ? 'light' : 'dark';
    await this.setTheme(next);
    return next;
  },

  updateCounters(partial) {
    if (!state.meta) return;
    state.meta = {
      ...state.meta,
      counts: { ...state.meta.counts, ...(partial.counts || {}) },
      tasks: partial.tasks ? { ...state.meta.tasks, ...partial.tasks } : state.meta.tasks,
      notes: partial.notes ? { ...state.meta.notes, ...partial.notes } : state.meta.notes,
      finance: partial.finance ? { ...state.meta.finance, ...partial.finance } : state.meta.finance,
    };
    emit('counters');
  },
};

applyTheme((() => {
  try {
    return localStorage.getItem('campusdesk:theme') || 'system';
  } catch {
    return 'system';
  }
})());
