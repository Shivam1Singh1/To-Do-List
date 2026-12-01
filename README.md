# To-Do List

A dependency-free to-do list that remembers your tasks between visits, with
filters, in-place editing, and an at-a-glance count of what is left.

Tasks are stored as structured JSON and every element is built with
`createElement` / `textContent`, so task text is only ever treated as text —
never as markup.

**Quick start:** clone the repository and open `index.html` in a browser —
there is nothing to install. See [Running the application](#running-the-application).

---

## Features

| Feature | Detail |
|---|---|
| **Add / complete / delete** | Click a task's checkbox to complete it, `×` to delete it |
| **Edit in place** | Double-click a task's text to edit it |
| **Enter to add** | Real `<form>` submit semantics, so Enter works as well as the Add button |
| **Persistence** | The list survives reloads via `localStorage` |
| **Filters** | All / Active / Done |
| **Clear done** | Bulk-removes completed tasks; appears only when something is completed |
| **Live count** | Remaining and completed totals, announced via `aria-live` |
| **Inline validation** | Blank and over-long input produce a message in the page, not a blocking `alert()` |
| **Legacy migration** | Lists saved by the previous storage format are recovered on first load |
| **Day / night themes** | Follows the OS by default; the ☾ / ☀ button in the header overrides it, and the choice is remembered — see [Theming](#theming) |
| **Accessible** | Real checkboxes, descriptive `aria-label`s, `role="alert"` errors, `aria-pressed` filters, visible focus rings, `prefers-reduced-motion` support |
| **Responsive** | Fluid `clamp()` type and spacing; long lists scroll inside the card |

---

## Technology stack

| Layer | Technology |
|---|---|
| Markup | HTML5 |
| Styling | CSS3 — custom properties, Flexbox, `color-mix()`, `appearance: none` custom checkboxes |
| Logic | Vanilla JavaScript (ES2020+), strict mode, no framework |
| Storage | `localStorage` (JSON) |
| Browser APIs | `localStorage`, `crypto.randomUUID()`, `DOMParser` |
| Build tooling | None — static files, zero dependencies, no install step |
| Tests | Node (built-in `WebSocket`) driving headless Chrome/Edge over the DevTools Protocol |

---

## Project structure

```
To-Do-List/
├── assets/
│   ├── icon.png            Favicon
│   ├── checked.png         Unused — see "Known issues"
│   └── unchecked.png       Unused — see "Known issues"
├── tests/
│   └── e2e.mjs             End-to-end suite, headless browser, no dependencies
├── index.html              Header, add form, filter bar, list, empty state
├── index.css               Theme tokens, task rows, custom checkbox
├── index.js                State, storage, rendering, event handling
├── package.json            Scripts only — the app itself has no dependencies
├── .gitignore
└── README.md
```

`index.html` sits at the repository root so the project can be published
directly with GitHub Pages without a build or a subdirectory path.

---

## Data model

Each task is a plain object:

```js
{
  id: "7c9e...",      // unique per task
  text: "Buy milk",   // trimmed, max 200 characters
  done: false
}
```

The array is serialised to `localStorage` under the key **`todo.items.v2`**.
The day/night choice is kept separately under **`todo.theme`**, so clearing
one never disturbs the other.

Stored data is treated as untrusted input. On load, `normalise()` discards
anything that is not an array of objects with string `text`, trims and caps the
text, coerces `done` to a boolean, and de-duplicates ids — so a hand-edited or
half-written storage value degrades to an empty list rather than breaking the
app.

### Legacy migration

An earlier version stored the list by writing the `<ul>`'s raw `innerHTML` into
`localStorage` under the key `data`. On first run, `migrateLegacy()` looks for
that key and, if present, parses it with `DOMParser` in an inert document —
which never executes scripts or loads images, unlike assigning to `innerHTML` —
recovers each task's text and completed state, then removes the old key.

---

## How it works

| Function | Responsibility |
|---|---|
| `newId()` | Returns `crypto.randomUUID()`, or a timestamp-and-random fallback where that API is unavailable |
| `load()` | Reads and parses stored tasks, falling back to legacy migration, then to `[]` |
| `normalise(value)` | Validates and repairs parsed storage before it reaches the renderer |
| `migrateLegacy()` | One-time rescue of the old `innerHTML` storage format |
| `save()` | Serialises the task array; failures (private mode) are caught so the session still works |
| `storedTheme()` | The explicit day/night choice, or `null` while the OS is in charge |
| `systemTheme()` | What the OS currently prefers |
| `applyTheme(theme)` | Sets `data-theme` and relabels the toggle |
| `setTheme(theme)` | Persists the choice (or clears it) and applies it |
| `visibleTasks()` | Applies the active filter |
| `createRow(id)` | Builds a row skeleton once |
| `updateRow(row, task)` | Writes task-dependent state into an existing row |
| `render()` | Reconciles the list against `visibleTasks()`, reusing rows by id, then updates the count, empty-state text, filter states and Clear-done visibility |
| `addTask(text)` | Validates, appends, persists and re-renders |
| `showError()` / `clearError()` | Drive the inline validation message |

State lives in two module-level variables — `tasks` (the array) and `filter`
(the active view) — and every mutation follows the same path: change state,
`save()`, `render()`.

`render()` reconciles rather than rebuilds: existing `<li>` elements are matched
to tasks by `data-id`, updated in place, moved only when genuinely out of order,
and removed when their task is gone. This keeps element identity stable across a
render, which matters for more than performance — rebuilding the list on every
toggle used to destroy the element a double-click was halfway through targeting,
which silently broke editing (see [Testing](#testing)). It also preserves scroll
position and stops the list flashing.

Clicks are handled by delegated listeners on the list (`[data-action]` for
toggle and remove), the filter bar, and the Clear-done button, so no per-row
listeners are attached and rows stay cheap to re-render.

---

## Running the application

No install, no build step. Open the file directly:

```bash
start index.html          # Windows
open index.html           # macOS
xdg-open index.html       # Linux
```

Or serve the folder with any static server:

```bash
npx serve .
```

> **Note on `localStorage`:** some browsers restrict storage on `file://`
> origins. If tasks do not persist when opening the file directly, serve the
> folder over HTTP instead.

---

## Theming

The header carries a ☾ / ☀ button that switches between the **day** and
**night** palettes. Three states resolve in order of precedence:

| Precedence | State | How it is expressed |
|---|---|---|
| 1 | The user pressed the toggle | `data-theme="dark"` / `"light"` on `<html>`, stored under `todo.theme` |
| 2 | The OS decides | `@media (prefers-color-scheme: dark)`, guarded by `:not([data-theme="light"])` |
| 3 | Fallback | The day palette, defined on bare `:root` |

Two details are worth knowing:

- **No flash of the wrong theme.** A stored choice is applied by a small
  inline script in `<head>`, before first paint. `index.js` is `defer`red, so
  waiting for it would show the day palette first and then repaint.
- **Choosing the theme the OS already wants hands control back to it.** Rather
  than pinning an override that happens to agree with the system, `setTheme()`
  removes the stored key — so if the OS later switches to night, the list
  follows. While no choice is stored, a live `matchMedia` listener keeps the
  page in step with the OS as it changes.

Every colour is a custom property, so the palettes are short token blocks at
the top of `index.css`. The day palette is defined on bare `:root`, so no
colour depends on a media query merely to exist; the night palette is declared
twice — once inside the media query so the OS can apply it, and once under
`:root[data-theme="dark"]` so an explicit choice wins on a light OS.

CSS offers no way to share one declaration between those two selectors, so the
duplication is unavoidable — but it is a standing invitation to drift. A test
asserts the two blocks stay token-for-token identical and fails if either is
edited alone.

### Surface tokens

Night is not simply day with the colours inverted. A dark card on a dark
backdrop reads as flat, so four tokens carry the surface treatment and differ
per theme:

| Token | Day | Night |
|---|---|---|
| `--card` | White | Lighter and bluer than the page, so the card sits *above* the backdrop |
| `--card-line` | `transparent` | A hairline that catches the card's edge |
| `--field` | Near-white | A visibly lifted input row |
| `--glow-a` / `--glow-b` | `transparent` | Two soft radial blooms over the page gradient |
| `--accent-glow` | `none` | A warm halo under the Add button |

Because the day values are `transparent` / `none`, the day theme renders
exactly as it did before the toggle existed.

---

## Testing

```bash
npm test                  # or: node tests/e2e.mjs
```

The suite has **no dependencies**. It serves the project on
`http://127.0.0.1:8731` — a secure context, so `crypto.randomUUID()` is
available — launches headless Chrome or Edge, and drives it over the Chrome
DevTools Protocol using Node's built-in `WebSocket` client. Interactions are
dispatched as **real mouse events**, not synthetic `.click()` calls, so label
forwarding and double-click sequencing behave exactly as they do for a user.

66 checks cover adding, completing, editing, deleting, filters, Clear done,
persistence across reload, inline validation, the empty state, legacy
migration, theming, palette drift, favicon resolution, and the absence of uncaught
exceptions.

Three groups are worth calling out, because each caught a real bug:

- **XSS** — a task named `<img src=x onerror="window.__xss=1">` is asserted to
  produce no `<img>` element, to leave `window.__xss` undefined, and to render
  as that literal string.
- **Hostile storage** — `"null"`, unparseable text, and arrays containing
  `null`, bare strings and objects without `text` are each asserted to leave a
  working app rather than a blank one.
- **Theming** — the OS preference is emulated over the DevTools Protocol, so
  all three precedence states are reachable: an explicit choice is asserted to
  beat a conflicting OS setting in both directions, and the computed card
  colour is read back to confirm the palette actually changed rather than just
  the attribute.

Set `CHROME` to override browser discovery, and `PORT` / `CDP_PORT` to move the
ports:

```bash
CHROME=/usr/bin/chromium npm test
```

---

## Configuration

| Constant | File | Value | Purpose |
|---|---|---|---|
| `STORAGE_KEY` | `index.js` | `todo.items.v2` | Current storage key |
| `LEGACY_KEY` | `index.js` | `data` | Old key, read once during migration |
| `MAX_LENGTH` | `index.js` | `200` | Maximum task length, enforced when adding, editing and loading |
| `THEME_KEY` | `index.js` | `todo.theme` | Stores an explicit day/night choice; absent while the OS decides |

`THEME_KEY` is duplicated as a literal in the inline `<head>` script — that
script has to run before `index.js` loads, so it cannot import the constant.
Change one and change the other.

Colours and spacing are CSS custom properties on `:root` in `index.css`; see
[Theming](#theming) for how the day and night blocks are layered.

---

## Security notes

- **No HTML sinks.** Task text reaches the DOM only through `textContent`;
  there is no `innerHTML`, `insertAdjacentHTML`, `eval()` or
  `document.write()` anywhere in the source. A task named
  `<img src=x onerror=alert(1)>` renders as that literal string.
- **Legacy data is parsed inertly.** The migration path uses `DOMParser`,
  which does not execute scripts or fetch subresources.
- **Storage is validated, not trusted.** See [Data model](#data-model).
- **No network calls, no third-party scripts, no cookies, no telemetry.** All
  data stays in the browser's own storage.

---

## Known issues and limitations

- **`assets/checked.png` and `assets/unchecked.png` are unused.** They were the
  checkbox images in the original build; the current CSS draws the checkbox with
  `appearance: none` and a CSS checkmark. They are retained only to avoid
  deleting assets, and can safely be removed.
- **Editing uses `window.prompt()`**, which is a blocking dialog and is
  suppressed in some embedded contexts. An inline edit field would be an
  improvement.
- **Data is per-browser.** `localStorage` is not shared across browsers,
  devices or private windows, and there is no export/import or sync.
- **No `LICENSE` file.** The repository does not state its licence, so default
  copyright applies and others cannot legally reuse it. Worth adding one.
- **Task order is insertion order only** — there is no drag-to-reorder, no due
  dates, and no priorities.

---

## Browser support

The binding requirement is CSS `color-mix()` — Chrome/Edge 111+, Firefox 113+,
Safari 16.2+. The JavaScript needs only optional catch binding (ES2019), and the
layout uses `100dvh` and `clamp()`. In older browsers the app still works; the
input row and filter hover states simply lose their blended backgrounds.

`crypto.randomUUID()` is used when available and falls back gracefully where it
is not — for example a plain-HTTP LAN address, which is not a secure context.
