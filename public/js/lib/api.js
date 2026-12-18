/**
 * Thin fetch wrapper. Every failure becomes an ApiError with a message that is
 * safe to show to the user.
 */

export class ApiError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = fields || null;
  }
}

async function request(method, path, { body, signal } = {}) {
  const options = {
    method,
    headers: { Accept: 'application/json' },
    signal,
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Cannot reach the CampusDesk server. Is it still running?');
  }
  if (response.status === 204) return null;
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const message =
      (data && data.error) ||
      (response.status === 404
        ? 'That item could not be found. It may have been deleted.'
        : `Request failed (${response.status}). Please try again.`);
    throw new ApiError(response.status, message, data && data.fields);
  }
  return data;
}

function withQuery(path, params) {
  if (!params) return path;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    query.set(key, String(value));
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

export const api = {
  get(path, params, options) {
    return request('GET', withQuery(path, params), options);
  },
  post(path, body, options) {
    return request('POST', path, { ...options, body: body ?? {} });
  },
  put(path, body, options) {
    return request('PUT', path, { ...options, body: body ?? {} });
  },
  patch(path, body, options) {
    return request('PATCH', path, { ...options, body: body ?? {} });
  },
  delete(path, options) {
    return request('DELETE', path, options);
  },

  // Domain shortcuts keep views readable.
  meta: () => request('GET', '/api/meta'),
  dashboard: (month) => request('GET', withQuery('/api/dashboard', { month })),
  tasks: (params) => request('GET', withQuery('/api/tasks', params)),
  task: (id) => request('GET', `/api/tasks/${id}`),
  createTask: (body) => request('POST', '/api/tasks', { body }),
  updateTask: (id, body) => request('PATCH', `/api/tasks/${id}`, { body }),
  deleteTask: (id) => request('DELETE', `/api/tasks/${id}`),
  reorderTasks: (items) => request('POST', '/api/tasks/reorder', { body: { items } }),
  notes: (params) => request('GET', withQuery('/api/notes', params)),
  note: (id) => request('GET', `/api/notes/${id}`),
  createNote: (body) => request('POST', '/api/notes', { body }),
  updateNote: (id, body) => request('PUT', `/api/notes/${id}`, { body }),
  transactions: (params) => request('GET', withQuery('/api/transactions', params)),
  summary: (params) => request('GET', withQuery('/api/finance/summary', params)),
  search: (q, signal) => request('GET', withQuery('/api/search', { q }), { signal }),
  notifications: () => request('GET', '/api/notifications'),
  activity: (limit = 40) => request('GET', withQuery('/api/activity', { limit })),
  settings: () => request('GET', '/api/settings'),
  saveSettings: (body) => request('PUT', '/api/settings', { body }),
  budget: (month) => request('GET', withQuery('/api/budgets', { month })),
  goals: () => request('GET', '/api/goals'),
  recurring: () => request('GET', '/api/recurring'),
  restore: (backup) => request('POST', '/api/restore', { body: { confirm: 'RESTORE', backup } }),
};

/** Download a JSON/CSV response through the browser. */
export async function downloadFile(path, fallbackName) {
  const response = await fetch(path, { headers: { Accept: '*/*' } });
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const data = await response.json();
      if (data && data.error) message = data.error;
    } catch {
      /* ignore */
    }
    throw new ApiError(response.status, message);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName || 'campusdesk-export';
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return filename;
}
