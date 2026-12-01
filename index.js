"use strict";

// To-Do List
//
// The original persisted the task list by shovelling the <ul>'s raw
// innerHTML into localStorage and assigning it straight back on load.
// That couples the saved data to the markup, re-parses untrusted
// storage as HTML on every visit, and loses any state that isn't
// expressible in the DOM.
//
// Tasks are now plain objects serialised as JSON, and every element is
// built with createElement/textContent, so a task called
// "<img onerror=...>" is only ever text.

const STORAGE_KEY = "todo.items.v2";
const LEGACY_KEY = "data";
// Kept in step with the pre-paint bootstrap in index.html.
const THEME_KEY = "todo.theme";
const MAX_LENGTH = 200;

const form = document.getElementById("todo-form");
const input = document.getElementById("input-box");
const list = document.getElementById("list-container");
const errorEl = document.getElementById("error");
const emptyEl = document.getElementById("empty");
const countEl = document.getElementById("count");
const clearButton = document.getElementById("clear-done");
const filterBar = document.getElementById("filters");
const themeButton = document.getElementById("theme-toggle");

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

let tasks = [];
let filter = "all";

// ---- helpers ----------------------------------------------------

// crypto.randomUUID() exists only in a secure context, so it is absent
// when the page is served over plain HTTP from a LAN address -- where
// this previously threw on the first Add and left the app unusable.
function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ---- day / night theme ------------------------------------------

// The explicit choice, or null when the OS is still in charge.
function storedTheme() {
    try {
        const saved = localStorage.getItem(THEME_KEY);
        return saved === "dark" || saved === "light" ? saved : null;
    } catch {
        return null;
    }
}

function systemTheme() {
    return darkQuery.matches ? "dark" : "light";
}

function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;

    // The button offers the other theme, so it is labelled by what it
    // does rather than by the state it is in -- no aria-pressed, which
    // would describe it as a checkbox-like toggle instead.
    const goingTo = theme === "dark" ? "day" : "night";
    const action = `Switch to ${goingTo} theme`;

    themeButton.textContent = theme === "dark" ? "☀" : "☾";
    themeButton.setAttribute("aria-label", action);
    themeButton.title = action;
}

function setTheme(theme) {
    try {
        // Choosing whatever the OS already wants hands control back to
        // it, so the list keeps following the system from then on.
        if (theme === systemTheme()) {
            localStorage.removeItem(THEME_KEY);
        } else {
            localStorage.setItem(THEME_KEY, theme);
        }
    } catch {
        // Private mode -- the choice still holds for this session.
    }

    applyTheme(theme);
}

themeButton.addEventListener("click", () => {
    setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

// Follow the OS while no explicit choice is stored.
darkQuery.addEventListener("change", () => {
    if (!storedTheme()) applyTheme(systemTheme());
});

// ---- storage ----------------------------------------------------

function load() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return normalise(JSON.parse(raw));
    } catch {
        // Corrupt or unavailable storage shouldn't blank the app.
    }

    return migrateLegacy();
}

// Stored JSON is untrusted input. Valid-but-wrong values -- a hand-edited
// key, a half-written array -- used to reach the renderer unchecked,
// where anything that wasn't an array threw on .filter() and left a
// permanently blank app that reloading couldn't clear. Unusable entries
// are dropped, and ids de-duplicated so toggle and delete always address
// exactly one task.
function normalise(value) {
    if (!Array.isArray(value)) return [];

    const seen = new Set();

    return value
        .filter((task) => task && typeof task.text === "string")
        .map((task) => {
            const id = typeof task.id === "string" && task.id && !seen.has(task.id)
                ? task.id
                : newId();
            seen.add(id);

            return {
                id,
                text: task.text.trim().slice(0, MAX_LENGTH),
                done: Boolean(task.done),
            };
        })
        .filter((task) => task.text);
}

// One-time rescue of lists saved by the old innerHTML format, so an
// existing user doesn't lose their tasks on upgrade.
function migrateLegacy() {
    try {
        const raw = localStorage.getItem(LEGACY_KEY);
        if (!raw) return [];

        // Parsed in an inert document — this never runs scripts or loads
        // images, unlike assigning to innerHTML.
        const parsed = new DOMParser().parseFromString(`<ul>${raw}</ul>`, "text/html");

        const recovered = [...parsed.querySelectorAll("li")].map((li) => {
            const span = li.querySelector("span");
            if (span) span.remove(); // drop the × delete affordance
            return {
                id: newId(),
                text: li.textContent.trim().slice(0, MAX_LENGTH),
                done: li.classList.contains("checked"),
            };
        }).filter((task) => task.text);

        // Persist before dropping the legacy key. Until the new key
        // exists the recovered list lives only in memory, and closing
        // the tab here used to lose every migrated task for good.
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(recovered));
            localStorage.removeItem(LEGACY_KEY);
        } catch {
            // Storage unavailable: keep the legacy key so the next
            // visit can retry the migration.
        }

        return recovered;
    } catch {
        return [];
    }
}

function save() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
    } catch {
        // Private mode — the list still works for this session.
    }
}

// ---- rendering --------------------------------------------------

function visibleTasks() {
    if (filter === "active") return tasks.filter((t) => !t.done);
    if (filter === "done") return tasks.filter((t) => t.done);
    return tasks;
}

// Builds the row skeleton once; updateRow() fills in anything that
// depends on the task itself.
function createRow(id) {
    const item = document.createElement("li");
    item.className = "task";
    item.dataset.id = id;

    const label = document.createElement("label");
    label.className = "task__label";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "task__check";
    checkbox.dataset.action = "toggle";

    const text = document.createElement("span");
    text.className = "task__text";

    label.append(checkbox, text);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "task__remove";
    remove.dataset.action = "remove";
    remove.textContent = "×";

    item.append(label, remove);
    return item;
}

function updateRow(row, task) {
    const checkbox = row.querySelector(".task__check");
    const text = row.querySelector(".task__text");
    const remove = row.querySelector(".task__remove");

    row.classList.toggle("task--done", task.done);
    checkbox.checked = task.done;
    checkbox.setAttribute("aria-label", `Mark "${task.text}" as ${task.done ? "not done" : "done"}`);
    remove.setAttribute("aria-label", `Delete "${task.text}"`);

    if (text.textContent !== task.text) {
        text.textContent = task.text; // never innerHTML
    }
}

function render() {
    const visible = visibleTasks();

    // Rows are reused rather than rebuilt. Clearing the list on every
    // render replaced the element a double-click was halfway through
    // targeting -- the first click toggles via the <label>, which
    // re-renders, so the second click hit a different node and the
    // dblclick-to-edit handler never saw .task__text. Reuse also keeps
    // scroll position and stops the list flashing on each toggle.
    const stale = new Map([...list.children].map((row) => [row.dataset.id, row]));
    let previous = null;

    for (const task of visible) {
        const row = stale.get(task.id) || createRow(task.id);
        stale.delete(task.id);
        updateRow(row, task);

        // Only move rows that are actually out of order, so untouched
        // rows keep their identity and their animation state.
        const wanted = previous ? previous.nextSibling : list.firstChild;
        if (row !== wanted) list.insertBefore(row, wanted);
        previous = row;
    }

    for (const row of stale.values()) row.remove();

    const remaining = tasks.filter((t) => !t.done).length;
    const done = tasks.length - remaining;

    countEl.textContent = tasks.length
        ? `${remaining} left${done ? ` · ${done} done` : ""}`
        : "";

    clearButton.hidden = done === 0;

    emptyEl.hidden = visible.length > 0;
    emptyEl.textContent = tasks.length === 0
        ? "Nothing here yet — add your first task above."
        : `No ${filter === "done" ? "completed" : "active"} tasks.`;

    // Scoped to the filter buttons: Clear-done is an action, not a
    // toggle, and was being given a misleading aria-pressed="false".
    for (const button of filterBar.querySelectorAll("button[data-filter]")) {
        const selected = button.dataset.filter === filter;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
    }
}

// ---- actions ----------------------------------------------------

function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
}

function clearError() {
    errorEl.hidden = true;
    errorEl.textContent = "";
}

function addTask(text) {
    const trimmed = text.trim();

    // An inline message rather than the original alert(), which blocks
    // the page and can't be styled or read in context.
    if (!trimmed) {
        showError("Type a task first.");
        input.focus();
        return;
    }

    if (trimmed.length > MAX_LENGTH) {
        showError(`Keep tasks under ${MAX_LENGTH} characters.`);
        return;
    }

    tasks.push({ id: newId(), text: trimmed, done: false });
    clearError();
    input.value = "";
    save();
    render();
}

form.addEventListener("submit", (event) => {
    event.preventDefault(); // also gives Enter-to-add, which was missing
    addTask(input.value);
});

input.addEventListener("input", clearError);

list.addEventListener("click", (event) => {
    const control = event.target.closest("[data-action]");
    if (!control) return;

    const id = control.closest(".task").dataset.id;
    const task = tasks.find((t) => t.id === id);
    if (!task) return;

    if (control.dataset.action === "toggle") {
        task.done = !task.done;
    } else if (control.dataset.action === "remove") {
        tasks = tasks.filter((t) => t.id !== id);
    }

    save();
    render();
});

// Double-click a task to edit it in place.
list.addEventListener("dblclick", (event) => {
    const text = event.target.closest(".task__text");
    if (!text) return;

    const id = text.closest(".task").dataset.id;
    const task = tasks.find((t) => t.id === id);
    if (!task) return;

    const edited = window.prompt("Edit task", task.text);
    if (edited === null) return;

    const trimmed = edited.trim();
    if (!trimmed) return;

    // The cap addTask() enforces -- editing bypassed it completely.
    if (trimmed.length > MAX_LENGTH) {
        showError(`Keep tasks under ${MAX_LENGTH} characters.`);
        return;
    }

    clearError();
    task.text = trimmed;
    save();
    render();
});

filterBar.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-filter]");
    if (!button) return;

    filter = button.dataset.filter;
    render();
});

clearButton.addEventListener("click", () => {
    tasks = tasks.filter((t) => !t.done);
    save();
    render();
});

applyTheme(storedTheme() || systemTheme());

tasks = load();
render();
