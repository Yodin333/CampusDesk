'use strict';

/**
 * Tiny route table. Patterns support :params, e.g. /api/tasks/:id/subtasks/:subtaskId.
 * Static routes are registered before parameterised ones so /notes/trash wins
 * over /notes/:id.
 */
function createRouter() {
  const routes = [];

  function add(method, pattern, handler) {
    routes.push({
      method,
      pattern,
      handler,
      segments: pattern.split('/').filter(Boolean),
    });
    return api;
  }

  const api = {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    put: (pattern, handler) => add('PUT', pattern, handler),
    patch: (pattern, handler) => add('PATCH', pattern, handler),
    delete: (pattern, handler) => add('DELETE', pattern, handler),

    routes,

    match(method, pathname) {
      const parts = pathname.split('/').filter(Boolean);
      for (const route of routes) {
        if (route.method !== method) continue;
        if (route.segments.length !== parts.length) continue;
        const params = {};
        let ok = true;
        for (let i = 0; i < route.segments.length; i++) {
          const seg = route.segments[i];
          if (seg.startsWith(':')) {
            if (!parts[i]) {
              ok = false;
              break;
            }
            params[seg.slice(1)] = parts[i];
          } else if (seg !== parts[i]) {
            ok = false;
            break;
          }
        }
        if (ok) return { handler: route.handler, params };
      }
      return null;
    },
  };

  return api;
}

module.exports = { createRouter };
