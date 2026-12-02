# To-Do List

## Application Overview

A single-page to-do list that persists tasks in the browser. Tasks can be added,
completed, edited in place, deleted and filtered, and the list survives reloads.
There is no backend, no build step and no runtime dependencies.

The application is covered by an end-to-end test suite that drives a real
browser page against a local static server.

## Key Features

- **Add, complete, edit in place and delete** tasks, with input capped at 200
  characters.
- **Filters** — All, Active and Completed — with a per-filter empty state and a
  live count of remaining tasks.
- **Clear completed** in one action.
- **Persistence** in `localStorage`, including a one-time migration from the
  previous storage format.
- **Light and dark themes**, persisted separately from the task list and
  defaulting to the operating-system preference, which is tracked live while no
  explicit choice has been made.
- **Resilient loading** — a corrupt, truncated or hand-edited store is
  normalised rather than throwing, so a bad value cannot leave the page blank.
- **Accessible** — labelled controls, keyboard-operable editing, and filter
  buttons exposing their pressed state.

## Technology Stack

| Layer | Technology |
|---|---|
| Markup | HTML5 |
| Styling | CSS3 — custom properties, attribute-driven theming |
| Logic | Vanilla JavaScript (ES modules, ES2020+), strict mode |
| Browser APIs | `localStorage`, `matchMedia`, `crypto.randomUUID` |
| Testing | End-to-end suite run under Node 22+ (`node tests/e2e.mjs`) |
| Dependencies | None (runtime or build) |
| Build tooling | None |

## Technical Implementation

**Nodes are built, never injected as markup.** Rows are created with
`createElement` and populated through `textContent`, and task text is never
passed through `innerHTML`. This is a deliberate correction of the original
design, which serialised rendered `innerHTML` into `localStorage` and assigned
it straight back on load — a stored-XSS path, since anything typed into the
input became live markup on the next visit. The current store holds plain data
objects only, so a task containing `<script>` is displayed as text.

**Defensive deserialisation.** `normalise()` treats the stored value as
untrusted: a non-array is discarded rather than being handed to `.filter()`,
every entry is checked for a string `text` field, and empty entries are dropped.
A separate `migrateLegacy()` reads the old `data` key once, recovers whatever
tasks it can, writes them in the current format and removes the legacy key, so
an upgrade neither loses existing tasks nor repeats the migration.

**Rendering.** `render()` derives everything visible from the task array and the
active filter: `visibleTasks()` applies the filter, rows are reconciled against
existing nodes rather than rebuilt wholesale, and the remaining count and empty
state are recomputed from the same source. Because the filter is plain state
rather than a DOM query, switching filters does not touch the store.

**Theme and task state are independent.** The two use separate storage keys and
separate code paths; clearing an explicit theme choice removes the key entirely,
which is what hands control back to the operating system. The test suite asserts
that toggling the theme preserves both the rendered tasks and the task store.

**Identity.** Each task carries a generated id, which is what lets a row be
located for edit, toggle and delete without depending on its position in the
list.

## Installation & Execution

No dependencies to install. Node 22 or newer is required only to run the tests.

```bash
# Open directly
start index.html                 # Windows
open index.html                  # macOS
xdg-open index.html              # Linux
```

```bash
# Or serve it
npm start                        # npx serve .
python3 -m http.server 8000      # http://localhost:8000
```

### Tests

The end-to-end suite starts its own static server on a fixed local port, so
nothing else may be bound to it while the tests run.

```bash
npm test                         # node tests/e2e.mjs
```

To deploy, publish the directory as a static site; no configuration is needed.
