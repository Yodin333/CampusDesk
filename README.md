# CampusDesk

A calm, offline-first workspace for tasks, notes and personal money.

CampusDesk is a **single-user local app**: the server runs on your computer, binds
to `127.0.0.1`, and stores everything in one SQLite file. There is no account, no
cloud, no telemetry and no npm dependency to install.

```bash
cd campusdesk
npm start
# open http://127.0.0.1:3000
```

Requires **Node.js 22.13 or newer** (developed and tested on Node 25.3 with the
built-in `node:sqlite` module). `npm start` hides Node's experimental warning.

---

## What is inside

| Module | Highlights |
|---|---|
| **Overview** | Greeting, today's focus, overdue and upcoming work, completion stats, weekly activity, recent notes, monthly income/expense, category split, recent transactions, quick add. |
| **Tasks** | Create, edit, complete, delete, archive; priority, due dates, reminders, lists, tags, subtasks, recurrence, linked notes; list, board and calendar views; filters, search, sort, drag-to-reorder; completed history and progress. |
| **Finance** | Income and expense transactions, hierarchical categories, payment methods, monthly summary, cash-flow chart, category breakdown, budgets with overspend warnings, savings goals, recurring rules, CSV export. Money is stored as integer minor units. |
| **Notes** | Markdown editor with write/split/preview, folders, tags, colors, pin, favorite, archive, search and sort, autosave, word/character counts, checklists, templates, `[[wiki links]]`, trash with restore and permanent delete, quick capture. |
| **Search** | One query across task titles, descriptions and tags; note titles, bodies, folders and tags; transaction titles, notes and category names. |
| **Settings** | Display name, theme, note sort order, currency code/symbol/locale, week start, default task list, JSON backup and restore, on-disk snapshots, recent activity, shortcut reference. |

Cross-module touches: turn a note into a task, attach a note to a task, attach a
task or note to a transaction, jump between modules from search and the activity
log.

---

## Project layout

```
campusdesk/
├── server.js                 HTTP entry point (PORT, HOST, CAMPUSDESK_DB)
├── server/
│   ├── app.js                app bootstrap, static files, security headers
│   ├── db.js                 SQLite open, additive migrations, backups, seeds
│   ├── http.js               request parsing, JSON/download responses, CSP
│   ├── router.js             tiny method + path router
│   ├── validate.js           field validators for every mutation
│   ├── models.js             shared row mapping / meta builders
│   ├── util.js               ids, dates, text and parsing helpers
│   └── routes/               tasks, notes, finance, dashboard, search, system
├── public/
│   ├── index.html            application shell (semantic, accessible)
│   ├── css/app.css           design system, themes, responsive layouts
│   └── js/
│       ├── app.js            boot, hash router, command palette, shortcuts
│       ├── theme-boot.js     applies saved theme before first paint
│       ├── lib/              dom, icons, api, store, toast, modal, menu,
│       │                     markdown, charts, format, rows, ui
│       ├── dialogs/          task, transaction, finance, note dialogs
│       └── views/            dashboard, tasks, finance, notes, search, settings
├── scripts/backup.js         `npm run backup`
├── tests/api.test.js         API + persistence test suite
├── data.db                   your live database (created on first run)
└── _backups/                 timestamped SQLite snapshots (10 kept)
```

The frontend is framework-free ES modules. A hash router (`#/tasks?view=today`)
renders one view at a time and returns an optional cleanup function. Shared state
lives in `lib/store.js`; every view talks to the server through `lib/api.js`.

---

## Data, backups and safety

- **Live data** is `data.db` next to the server (override with `CAMPUSDESK_DB`).
- SQLite runs in WAL mode. On every start, and before a restore, a consistent
  snapshot is written to `_backups/` with `VACUUM INTO`. The ten newest snapshots
  are kept.
- **Settings → Data & backups** can download a portable JSON export
  (`GET /api/backup`), write a manual on-disk snapshot, download any snapshot, or
  restore a JSON export. Restore requires typing `RESTORE` and writes a
  `pre-restore` safety snapshot first.
- Migrations are **additive only**: new tables, columns and indexes, tracked with
  `PRAGMA user_version`. Existing rows are never dropped or rewritten.
- The original `tasks` / `expenses` tables are preserved. Legacy `expenses` were
  copied once into `transactions`; the old table remains on disk untouched.
- `npm run backup` writes a snapshot without opening the UI.
- Keep exports somewhere safe. They are your recovery plan.

This is a local single-user tool, not a multi-user service. The server refuses
nothing but binds to localhost by default; if you set `HOST=0.0.0.0` anyone who
can reach the port can read and change your data. There is deliberately no auth.
Security headers include a strict CSP (`script-src 'self'`), `X-Content-Type-
Options`, `X-Frame-Options` and a referrer policy. SQL is always parameterised,
request bodies are capped at 25 MB, and backup downloads are validated against
the `_backups/` directory listing.

---

## Settings

Defaults: currency `NPR` / `Rs` / `en-IN`, week starts Monday, theme follows the
system, notes sort by last edit, default task list `General`.

Validated values: display name ≤ 60 characters; currency code exactly three
uppercase letters; symbol 1–6 characters; locale like `en-IN`; week start 0–6;
theme `light|dark|system`; notes sort `updated|created|title`.

---

## Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl/Cmd + K` or `/` | Search everything |
| `N` | Quick add menu |
| `Shift + N` | New note |
| `E` | Add expense |
| `G` then `D` / `T` / `F` / `N` / `S` | Go to dashboard / tasks / finance / notes / settings |
| `?` | Shortcut reference |
| `Esc` | Close dialog, palette or menu |

Shortcuts are suppressed while typing in an input, textarea or contenteditable
element.

---

## API overview

All endpoints return JSON (errors as `{ "error": "message", "fields": {...} }`),
except downloads. Mutations accept an optional `client_id` for idempotency.
Finance request bodies use major units (`amount`, `limit`, `target`, `saved`);
responses expose major convenience values plus `*_minor` where relevant.

| Area | Endpoints |
|---|---|
| System | `GET /api/health`, `GET /api/meta`, `GET/PUT /api/settings`, `GET /api/activity`, `GET /api/backup`, `POST /api/restore`, `GET/POST /api/backups`, `GET /api/backups/:name` |
| Tasks | `GET /api/tasks/meta`, `GET/POST /api/tasks`, `GET/PUT/PATCH/DELETE /api/tasks/:id`, `POST /api/tasks/reorder`, `POST /api/tasks/:id/subtasks`, `PUT/DELETE /api/subtasks/:id` |
| Notes | `GET /api/notes/meta`, `GET/POST /api/notes`, `GET/PUT/PATCH/DELETE /api/notes/:id`, `POST /api/notes/:id/restore`, `DELETE /api/notes/trash` |
| Finance | `GET /api/finance/meta`, categories and methods CRUD, `GET/POST /api/transactions`, `GET/PUT/PATCH/DELETE /api/transactions/:id`, `GET /api/finance/summary`, budgets, goals (+ `POST /api/goals/:id/contribute`), recurring (+ `POST /api/recurring/:id/run`), `GET /api/finance/export.csv` |
| Dashboard | `GET /api/dashboard`, `GET /api/notifications` |
| Search | `GET /api/search?q=&limit=` |

Task list query: `view=all|today|upcoming|overdue|completed|archived`, plus
`status`, `q`, `list`, `tag`, `priority`, `sort`, `limit`, `offset`.
Note list query: `view=all|favorites|pinned|archive|trash`, plus `folder`, `tag`,
`q`, `sort`, `limit`, `offset`.

Example:

```bash
curl http://127.0.0.1:3000/api/tasks?view=today
curl -X POST http://127.0.0.1:3000/api/transactions \
  -H "Content-Type: application/json" \
  -d '{"kind":"expense","amount":180.50,"title":"Canteen lunch","occurred_on":"2026-12-14"}'
```

---

## Tests

```bash
npm test
```

`tests/api.test.js` starts the real server against a throwaway database and
covers: metadata and empty states, task lifecycle/validation/recurrence,
note autosave/search/trash/restore/empty, money precision and finance summaries,
budgets, goals, recurring rules, CSV export, settings validation, global search,
activity, notifications, backup export/restore round-trip, and unknown-route
errors. The suite runs with Node's built-in test runner; no test dependency is
installed.

Current result on Node 25.3: **7/7 tests pass**. A separate headless-Edge smoke
run exercised the real UI end to end (dashboard, every route, palette,
notifications, themes, note templates/editor/autosave/preview/trash/restore,
note→task, task CRUD, transaction CRUD, snapshots, restore guard, search, deep
links, mobile layout, dark theme, console/network hygiene) with **44/44 checks
passing**.

---

## Design notes

- Warm neutral palette, one accent, careful borders and shadows; no gradient
  hero or dashboard clichés.
- Light, dark and system themes. `theme-boot.js` applies the saved theme before
  paint so there is no flash.
- Responsive from wide desktop down to a 390 px phone: collapsible sidebar,
  bottom bar, stacked notes panes, scrollable segmented controls.
- Accessible focus rings, skip link, labelled controls, `aria-live` regions for
  toasts and search results, keyboard-operable rows and menus, and reduced-motion
  support.
- Loading skeletons, explicit empty states, error states with retry, success and
  undo toasts, and busy states on destructive actions.

---

## Good to know

- Money is integer minor units (`amount_minor`) in the database; the UI and API
  accept major units with up to two decimals.
- Recurring tasks keep the completed copy as history and create the next
  occurrence. Recurring finance rules post a transaction when run.
- Notes use soft delete; permanent delete requires an explicit confirmation and
  `?permanent=1`.
- `node:sqlite` is still marked experimental by Node, so direct `node server.js`
  may print a warning. `npm start` suppresses it.
