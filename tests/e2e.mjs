// End-to-end tests for the To-Do List.
//
// Serves the project over http://127.0.0.1 (a secure context, so
// crypto.randomUUID is available) and drives a headless Chrome or
// Edge over the DevTools Protocol using real mouse and form events.
// No dependencies -- Node's built-in WebSocket client is enough.
//
// Run:  node tests/e2e.mjs      (or: npm test)
// Needs: Node 22+ and a Chromium-based browser.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.PORT) || 8731;
const DEBUG_PORT = Number(process.env.CDP_PORT) || 9333;

// Set CHROME to override, e.g. CHROME=/usr/bin/chromium npm test
const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const BROWSER = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!BROWSER) {
  console.error('No Chrome or Edge found. Set CHROME to the browser executable.');
  process.exit(2);
}
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const chrome = spawn(BROWSER, [
  '--headless=new', '--remote-debugging-port=' + DEBUG_PORT, '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'todo-e2e-')),
  'about:blank',
], { stdio: 'ignore' });

async function wsUrl() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/list')).json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Chrome did not expose a debugging target');
}

const ws = new WebSocket(await wsUrl());
await new Promise((r) => (ws.onopen = r));

let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
  } else if (msg.method) events.push(msg);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});

const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('page threw: ' + ((d.exception && d.exception.description) || d.text));
  }
  return r.result.value;
};

await send('Page.enable');
await send('Runtime.enable');

// Auto-dismiss dialogs so prompt() cannot block the run, and record them.
let dialogs = [];
const watchDialogs = setInterval(async () => {
  for (const e of events.filter((x) => x.method === 'Page.javascriptDialogOpening')) {
    dialogs.push(e.params);
    events.splice(events.indexOf(e), 1);
    await send('Page.handleJavaScriptDialog', { accept: true, promptText: 'EDITED BY TEST' }).catch(() => {});
  }
}, 40);

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));

// Polls instead of sleeping. Fixed delays made the suite intermittently fail
// when a reload happened to run long; this waits for the condition itself and
// only gives up at the timeout. Evaluation errors mid-navigation are expected
// and ignored.
const waitFor = async (expr, label = expr, timeout = 10000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // navigating
    try { if (await evaluate(expr)) return; } catch {}
    await settle(50);
  }
  throw new Error('timed out waiting for: ' + label);
};

await send('Page.navigate', { url: 'http://127.0.0.1:' + PORT + '/index.html' });
await settle(800);

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass, detail });
  console.log('  ' + (pass ? 'PASS' : 'FAIL') + '  ' + name + (detail ? ' -- ' + detail : ''));
};

const box = (sel) => evaluate(
  '(() => { const e = document.querySelector(' + JSON.stringify(sel) + ');' +
  ' if (!e) return null; const r = e.getBoundingClientRect();' +
  ' return {x: r.x + r.width/2, y: r.y + r.height/2}; })()'
);
const clickAt = async (p, clickCount = 1) => {
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount });
};
const submit = (text) => evaluate(
  'document.getElementById("input-box").value = ' + JSON.stringify(text) + ';' +
  'document.getElementById("todo-form").dispatchEvent(new Event("submit", {cancelable:true}));'
);
// The marker lives on the outgoing document only, so its absence proves the
// new document is live -- otherwise the first poll can answer from the page
// we are still navigating away from.
const reload = async (pre = '') => {
  await evaluate('window.__old = true;');
  await evaluate(pre + 'location.reload()');
  await waitFor(
    '!window.__old && document.readyState === "complete"'
    + ' && !!document.getElementById("todo-form") && !!document.getElementById("theme-toggle")',
    'the app to come back after reload'
  );
};
const count = () => evaluate('document.querySelectorAll(".task").length');

await reload('localStorage.clear();');

check('crypto.randomUUID available over localhost', await evaluate('!!crypto.randomUUID'));

// ---------- add through real UI events ----------
await evaluate('document.getElementById("input-box").value = "Write the README"');
await clickAt(await box('#todo-form button'));
await settle();
check('Add button appends a task', (await count()) === 1);
check('task text renders correctly',
  (await evaluate('document.querySelector(".task__text").textContent')) === 'Write the README');
check('input is cleared after adding', (await evaluate('document.getElementById("input-box").value')) === '');

// ---------- XSS ----------
const payload = '<img src=x onerror="window.__xss=1">';
await evaluate('document.getElementById("input-box").value = ' + JSON.stringify(payload));
await clickAt(await box('#todo-form button'));
await settle(300);
check('markup in a task does not execute', (await evaluate('window.__xss === undefined')));
check('markup produces no img element', (await evaluate('document.querySelectorAll(".task img").length')) === 0);
check('markup is kept as literal text', await evaluate(
  '[...document.querySelectorAll(".task__text")].some(e => e.textContent === ' + JSON.stringify(payload) + ')'
));

// ---------- persistence ----------
await reload();
check('tasks persist across reload', (await count()) === 2);

// ---------- toggle ----------
await clickAt(await box('.task__check'));
await settle();
check('checkbox toggles done state',
  await evaluate('document.querySelector(".task").classList.contains("task--done")'));
check('Clear done appears once something is done',
  await evaluate('!document.getElementById("clear-done").hidden'));
check('count reflects completion',
  (await evaluate('document.getElementById("count").textContent')).includes('done'));
check('Clear done carries no misleading aria-pressed',
  (await evaluate('document.getElementById("clear-done").hasAttribute("aria-pressed")')) === false);

// ---------- clicking the row text also toggles (label semantics) ----------
const doneBefore = await evaluate('document.querySelector(".task").classList.contains("task--done")');
await clickAt(await box('.task__text'));
await settle();
check('clicking the task text toggles it',
  (await evaluate('document.querySelector(".task").classList.contains("task--done")')) !== doneBefore);

// ---------- THE KEY TEST: double-click to edit ----------
dialogs = [];
const beforeDone = await evaluate('document.querySelector(".task").classList.contains("task--done")');
const textBox = await box('.task__text');
await clickAt(textBox, 1);
await clickAt(textBox, 2);
await settle(700);
check('double-click opens the edit prompt', dialogs.length > 0,
  dialogs.length ? 'prompt: "' + dialogs[0].message + '"' : 'NO DIALOG -- edit never triggered');
if (dialogs.length) {
  check('edited text is applied', await evaluate(
    '[...document.querySelectorAll(".task__text")].some(e => e.textContent === "EDITED BY TEST")'
  ));
}
const afterDone = await evaluate('document.querySelector(".task").classList.contains("task--done")');
check('double-click leaves the done state unchanged', beforeDone === afterDone,
  'before=' + beforeDone + ' after=' + afterDone);

// ---------- filters ----------
await reload('localStorage.clear();');
await submit('alpha');
await submit('beta');
await waitFor('!!document.querySelector(".task__check")', 'a task row to render');
await evaluate('document.querySelector(".task__check").click()');
await settle();
check('form submit (Enter) adds tasks', (await count()) === 2);
await clickAt(await box('[data-filter="active"]'));
await settle();
check('Active filter shows only unfinished', (await count()) === 1);
await clickAt(await box('[data-filter="done"]'));
await settle();
check('Done filter shows only completed', (await count()) === 1);
check('active filter button is marked aria-pressed',
  (await evaluate('document.querySelector(\'[data-filter="done"]\').getAttribute("aria-pressed")')) === 'true');
check('empty-state copy stays hidden when rows exist',
  await evaluate('document.getElementById("empty").hidden'));

// ---------- validation ----------
await clickAt(await box('[data-filter="all"]'));
await settle();
await evaluate('document.getElementById("input-box").value = "   "');
await clickAt(await box('#todo-form button'));
await settle();
check('blank input shows an inline error', await evaluate('!document.getElementById("error").hidden'));
check('blank input adds nothing', (await count()) === 2);
await evaluate('document.getElementById("input-box").value = "x".repeat(250)');
await clickAt(await box('#todo-form button'));
await settle();
check('over-long input is rejected',
  (await evaluate('document.getElementById("error").textContent')).includes('200'));
check('over-long input adds nothing', (await count()) === 2);

// ---------- corrupt storage must not brick the app ----------
await reload('localStorage.setItem("todo.items.v2", "null");');
check('stored "null" does not break the app',
  (await evaluate('!!document.getElementById("todo-form")')) && (await count()) === 0);
await submit('still works');
await settle();
check('app remains usable after corrupt storage', (await count()) === 1);

await reload('localStorage.setItem("todo.items.v2", JSON.stringify([{nope:1},"str",null,{text:"survivor"}]));');
check('malformed entries dropped, valid kept', (await count()) === 1);
check('surviving entry is the valid one',
  (await evaluate('document.querySelector(".task__text").textContent')) === 'survivor');

await reload('localStorage.setItem("todo.items.v2", "{not json");');
check('unparseable storage does not break the app',
  (await evaluate('!!document.getElementById("todo-form")')) && (await count()) === 0);

// ---------- legacy migration ----------
const legacy = '<li class="checked">old done<span>\u00d7</span></li><li>old open<span>\u00d7</span></li>';
await reload('localStorage.clear(); localStorage.setItem("data", ' + JSON.stringify(legacy) + ');');
check('legacy list is migrated', (await count()) === 2);
check('legacy completed state preserved',
  (await evaluate('document.querySelectorAll(".task--done").length')) === 1);
check('legacy key removed after migration', await evaluate('localStorage.getItem("data") === null'));
check('legacy delete affordance stripped from text', await evaluate(
  '[...document.querySelectorAll(".task__text")].every(e => !e.textContent.includes("\u00d7"))'
));
await reload();
check('migrated list persists in the new format', (await count()) === 2);

// ---------- clear done / delete ----------
await reload('localStorage.clear();');
await submit('a'); await submit('b'); await submit('c');
await waitFor('!!document.querySelector(".task__check")', 'a task row to render');
await evaluate('document.querySelector(".task__check").click()');
await settle();
await clickAt(await box('#clear-done'));
await settle();
check('Clear done removes only completed tasks', (await count()) === 2);
check('Clear done hides itself again', await evaluate('document.getElementById("clear-done").hidden'));
await clickAt(await box('.task__remove'));
await settle();
check('delete removes a single task', (await count()) === 1);
await reload();
check('deletions persist', (await count()) === 1);

// ---------- empty state ----------
await clickAt(await box('.task__remove'));
await settle();
check('empty state appears with no tasks', await evaluate(
  '!document.getElementById("empty").hidden && document.getElementById("empty").textContent.includes("Nothing here yet")'
));

// ---------- day / night theme ----------

// The OS preference is emulated, so all three precedence states are
// reachable: explicit choice, OS preference, and the day fallback.
const setMedia = (scheme) => send('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-color-scheme', value: scheme }],
});
const theme = () => evaluate('document.documentElement.dataset.theme');
const cardBg = () => evaluate('getComputedStyle(document.querySelector(".todo-app")).backgroundColor');
const themeLabel = () => evaluate('document.getElementById("theme-toggle").getAttribute("aria-label")');
const themeKey = () => evaluate('localStorage.getItem("todo.theme")');

await setMedia('light');
await reload('localStorage.clear();');
check('light OS + no choice -> day', (await theme()) === 'light');
const dayBg = await cardBg();
check('day card is light', dayBg === 'rgb(255, 255, 255)', dayBg);
check('toggle offers night while in day', (await themeLabel()).includes('night'));

await clickAt(await box('#theme-toggle'));
await settle();
check('clicking the toggle switches to night', (await theme()) === 'dark');

// The card eases over 250ms -- sample only once it has landed, or the
// captured colour is a mid-transition blend.
await settle(450);
const nightBg = await cardBg();
check('night repaints the card', nightBg !== dayBg, nightBg);
check('toggle offers day while in night', (await themeLabel()).includes('day'));
check('night choice is stored', (await themeKey()) === 'dark');

await reload();
check('night choice survives reload', (await theme()) === 'dark');
check('night palette survives reload', (await cardBg()) === nightBg);

await clickAt(await box('#theme-toggle'));
await settle();
check('returning to the OS preference clears the override', (await themeKey()) === null);
check('day is active again', (await theme()) === 'light');

await setMedia('dark');
await reload('localStorage.clear();');
check('dark OS + no choice -> night', (await theme()) === 'dark');
check('dark OS uses the night palette', (await cardBg()) === nightBg);

await reload('localStorage.setItem("todo.theme", "light");');
check('explicit day beats a dark OS', (await theme()) === 'light');
check('explicit day keeps the light card', (await cardBg()) === dayBg);

await setMedia('light');
await reload('localStorage.setItem("todo.theme", "dark");');
check('explicit night beats a light OS', (await theme()) === 'dark');
check('explicit night keeps the dark card', (await cardBg()) === nightBg);

// The inline bootstrap must run before the deferred app script, or a stored
// night choice flashes the day palette before the app gets to it. Matched
// against the script tag, not the bare filename -- the inline script's own
// comment mentions index.js and would otherwise win the indexOf race.
check('theme bootstrap precedes the deferred app script', await evaluate(
  '(() => { const h = document.documentElement.outerHTML;' +
  ' const t = h.indexOf("todo.theme");' +
  ' return t > -1 && t < h.indexOf(\'src="index.js"\'); })()'
));

// Theming must not disturb the list or its storage.
await reload('localStorage.clear();');
await submit('themed task');
await clickAt(await box('#theme-toggle'));
await settle();
check('toggling the theme preserves tasks', (await count()) === 1);
check('toggling the theme leaves the task store alone',
  (await evaluate('JSON.parse(localStorage.getItem("todo.items.v2")).length')) === 1);
check('theme and tasks use separate storage keys', await evaluate(
  'localStorage.getItem("todo.theme") !== null && localStorage.getItem("todo.items.v2") !== null'
));

// ---------- the duplicated night palette must not drift ----------

// The night tokens are declared twice -- once in the media query so the OS
// can apply them, once under [data-theme="dark"] so an explicit choice wins.
// CSS has no way to share one block between the two, so this asserts they
// stay byte-identical rather than trusting whoever edits them next.
const cssSrc = fs.readFileSync(path.join(ROOT, 'index.css'), 'utf8');
const tokensOf = (block) => (block.match(/--[\w-]+:[^;]+;/g) || [])
  .map((t) => t.replace(/\s+/g, ' ').trim()).sort();

const osNight = cssSrc.match(/:root:not\(\[data-theme="light"\]\)\s*\{([\s\S]*?)\n {4}\}/);
const pickedNight = cssSrc.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/);

check('both night palette blocks are present', !!osNight && !!pickedNight);
if (osNight && pickedNight) {
  const a = tokensOf(osNight[1]);
  const b = tokensOf(pickedNight[1]);
  check('the two night palettes are identical', JSON.stringify(a) === JSON.stringify(b),
    a.length === b.length ? '' : `${a.length} vs ${b.length} tokens`);
  check('the night palette actually defines tokens', a.length > 5, `${a.length} tokens`);
}

// ---------- assets ----------
check('favicon asset is reachable',
  (await evaluate('fetch("assets/icon.png").then(r => r.ok).catch(() => false)')) === true);

// ---------- no uncaught exceptions ----------
const thrown = events.filter((e) => e.method === 'Runtime.exceptionThrown');
check('no uncaught page exceptions', thrown.length === 0,
  thrown.map((e) => (e.params.exceptionDetails.exception || {}).description).join(' | '));

clearInterval(watchDialogs);
const failed = results.filter((r) => !r.pass);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
if (failed.length) {
  console.log('FAILED:\n' + failed.map((f) => '  - ' + f.name + (f.detail ? ' -- ' + f.detail : '')).join('\n'));
}

ws.close(); chrome.kill(); server.close();
process.exit(failed.length ? 1 : 0);
