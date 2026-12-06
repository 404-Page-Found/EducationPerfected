// Wiring contract for the Electron shell (app/main.js, app/preload.js) and static
// safety checks for the renderer. Runs without the Electron binary or a display:
// the electron module is stubbed at the CommonJS loader.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');

function fakeSession() {
    const calls = [];
    const record = name => (...args) => { calls.push([name, ...args]); return Promise.resolve({ ok: true }); };
    return {
        calls,
        getState: record('getState'),
        refreshSetup: record('refreshSetup'),
        saveLogin: record('saveLogin'),
        forgetLogin: record('forgetLogin'),
        startSession: record('startSession'),
        completeWizard: record('completeWizard'),
        action: record('action'),
        respondReflection: record('respondReflection'),
        checkUpdate: record('checkUpdate'),
        applyUpdate: record('applyUpdate'),
        close: record('close'),
        setOnEvent(fn) { this.onEvent = fn; },
    };
}

function fakeElectron() {
    const handlers = new Map();
    const listeners = new Map();
    const windows = [];
    const opened = [];
    const electron = {
        shell: { openExternal: url => { opened.push(url); return Promise.resolve(); } },
        app: {
            quit: () => { listeners.set('quit-called', true); },
            on: (name, fn) => listeners.set(name, fn),
            whenReady: () => Promise.resolve(),
            commandLine: { appendSwitch: () => {} },
            getPath: name => path.join(os.tmpdir(), 'ep-shell-test-' + name),
            setPath: () => {},
            _listeners: listeners,
        },
        BrowserWindow: function (options) {
            this.options = options;
            this.webContents = { send: (channel, payload) => { this.sent = this.sent || []; this.sent.push([channel, payload]); } };
            this.isDestroyed = () => false;
            this.loadFile = file => { this.file = file; };
            this.on = () => {};
            windows.push(this);
        },
        ipcMain: {
            handle: (channel, fn) => handlers.set(channel, fn),
            _handlers: handlers,
        },
    };
    return { electron, handlers, listeners, windows, opened };
}

// Flags any remote target the renderer could load or navigate to. Decodes the
// character references browsers apply to attribute values, then checks every
// URL-bearing attribute (quoted, unquoted or each srcset candidate), meta refresh
// targets and CSS url()/@import. Plain-text URLs such as a disclaimer link are allowed.
const NAMED_REFERENCES = { tab: '\t', newline: '\n', colon: ':', sol: '/' };
const URL_ATTRIBUTES = new Set(['src', 'href', 'poster', 'data', 'manifest', 'action', 'formaction', 'background', 'xlink:href', 'codebase', 'cite', 'longdesc', 'icon', 'ping', 'lowsrc', 'dynsrc']);

function decodeReferences(value) {
    return value
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);?/g, (_, dec) => String.fromCodePoint(Number(dec)))
        .replace(/&(tab|newline|colon|sol);?/gi, (_, name) => NAMED_REFERENCES[name.toLowerCase()]);
}

function hasRemoteTarget(markup) {
    // Browsers drop whitespace and control characters from URLs and read backslashes as slashes.
    const isRemote = decoded => /^(?:https?:)?\/\//i.test(decoded.replace(/[\u0000-\u0020'"]/g, '').replace(/\\/g, '/'));
    // Attributes are located in the raw markup, as the HTML parser does; only their values are decoded.
    for (const [, rawName, doubleQuoted, singleQuoted, bare] of markup.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`]+))/gi)) {
        const name = rawName.toLowerCase();
        const value = decodeReferences(doubleQuoted ?? singleQuoted ?? bare);
        // A ping attribute is a list of URLs; each token is a separate target.
        const targets = name === 'ping' ? value.split(/[\u0000-\u0020]+/) : [value];
        if (URL_ATTRIBUTES.has(name) && targets.some(isRemote)) return true;
        const refresh = name === 'content' ? value.match(/\burl\s*=\s*(.*)$/i) : null;
        if (refresh && isRemote(refresh[1])) return true;
    }
    for (const [, doubleQuoted, singleQuoted, bare] of markup.matchAll(/\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^>]*))/gi)) {
        if (decodeReferences(doubleQuoted ?? singleQuoted ?? bare).split(',').some(isRemote)) return true;
    }
    for (const [, target] of markup.matchAll(/\burl\(([^)]*)\)/gi)) if (isRemote(decodeReferences(target))) return true;
    for (const [, target] of markup.matchAll(/@import\s*(?:url\()?([^;>]*)/gi)) if (isRemote(decodeReferences(target))) return true;
    return false;
}

async function main() {
    const { createElectronApp, IPC } = require('../app/main');
    const { electron, handlers, listeners, windows, opened } = fakeElectron();
    const session = fakeSession();
    createElectronApp({ electron, session }).start();

    // Every IPC channel maps onto the matching session method, nothing else.
    const expected = [
        [IPC.getState, 'getState', []],
        [IPC.refreshSetup, 'refreshSetup', []],
        [IPC.saveLogin, 'saveLogin', ['a@b.c', 'pw']],
        [IPC.forgetLogin, 'forgetLogin', []],
        [IPC.startSession, 'startSession', []],
        [IPC.completeWizard, 'completeWizard', []],
        [IPC.action, 'action', ['start', undefined]],
        [IPC.reflectionRespond, 'respondReflection', [7, 'text']],
        [IPC.checkUpdate, 'checkUpdate', []],
        [IPC.applyUpdate, 'applyUpdate', []],
    ];
    const byName = (a, b) => String(a).localeCompare(String(b));
    assert.deepEqual([...handlers.keys()].sort(byName), [...expected.map(([channel]) => channel), IPC.openDisclaimer].sort(byName));
    await new Promise(resolve => setImmediate(resolve)); // let start()'s setup probe land
    session.calls.length = 0;
    for (const [channel, , args] of expected) await handlers.get(channel)({}, ...args);
    // Full argument comparison: dropped or swapped IPC payloads fail here.
    assert.deepEqual(session.calls, expected.map(([, method, args]) => {
        if (method === 'saveLogin') return ['saveLogin', { email: args[0], password: args[1] }];
        return [method, ...args];
    }));
    await handlers.get(IPC.openDisclaimer)({});
    assert.deepEqual(opened, ['https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md']);
    console.log('ok ipc channel mapping');

    // The window is sandboxed, isolated and loads only the bundled renderer.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(windows.length, 1);
    const prefs = windows[0].options.webPreferences;
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.sandbox, true);
    assert.ok(prefs.preload.endsWith(path.join('app', 'preload.js')));
    assert.ok(windows[0].file.endsWith(path.join('app', 'renderer', 'index.html')));
    console.log('ok window security preferences');

    // The webview lock is wired onto each embedder webContents (the Electron
    // event is webContents-level; a Session-level listener would never fire),
    // and it locks the guest preferences and keeps the guest unthrottled.
    const onWebContentsCreated = listeners.get('web-contents-created');
    assert.equal(typeof onWebContentsCreated, 'function');
    const attachListeners = new Map();
    const embedder = {
        getType: () => 'window',
        on: (name, fn) => attachListeners.set(name, fn),
    };
    onWebContentsCreated({}, embedder);
    onWebContentsCreated({}, { getType: () => 'webview', on: () => assert.fail('guest webContents must not be wired') });
    const onWillAttach = attachListeners.get('will-attach-webview');
    assert.equal(typeof onWillAttach, 'function');
    const guestPrefs = { preload: 'evil.js', preloadURL: 'file:///evil.js', contextIsolation: false, sandbox: false, nodeIntegration: true, backgroundThrottling: true };
    onWillAttach({}, guestPrefs);
    assert.deepEqual(guestPrefs, { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false });
    console.log('ok webview attach lock and background throttling');

    // Closing the last window drains the session before quitting; app.quit()
    // waits even for a deferred close().
    let releaseClose;
    session.close = () => new Promise(resolve => { releaseClose = () => { session.calls.push(['close']); resolve({ ok: true }); }; });
    const beforeQuit = listeners.get('before-quit');
    let prevented = false;
    beforeQuit({ preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(listeners.get('quit-called'), undefined); // still waiting on close
    releaseClose();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(session.calls.some(([name]) => name === 'close'));
    assert.equal(listeners.get('quit-called'), true);

    // The window-all-closed path triggers the same drain-and-quit on a fresh app.
    const second = fakeElectron();
    const secondSession = fakeSession();
    createElectronApp({ electron: second.electron, session: secondSession }).start();
    second.listeners.get('window-all-closed')();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(secondSession.calls.some(([name]) => name === 'close'));
    assert.equal(second.listeners.get('quit-called'), true);
    console.log('ok quit drains the session');

    // The preload exposes exactly the allowlisted API over fixed channels. The
    // electron import is stubbed at the CommonJS loader; no code is evaluated
    // outside Node's own module machinery.
    const exposed = {};
    const ipcCalls = [];
    const electronStub = {
        contextBridge: { exposeInMainWorld: (key, value) => { exposed[key] = value; } },
        ipcRenderer: {
            invoke: (channel, ...args) => { ipcCalls.push(['invoke', channel, ...args]); return Promise.resolve(); },
            on: channel => { ipcCalls.push(['on', channel]); },
        },
    };
    const originalLoad = Module._load;
    Module._load = function (request, ...rest) {
        if (request === 'electron') return electronStub;
        return originalLoad.call(this, request, ...rest);
    };
    try { require('../app/preload'); } finally { Module._load = originalLoad; }
    const api = exposed.educationPerfected;
    assert.deepEqual(Object.keys(api).sort(byName), [
        'action', 'applyUpdate', 'checkUpdate', 'completeWizard', 'forgetLogin', 'getState',
        'onMaintenanceProgress', 'onReflectionRequest', 'onReflectionSettled', 'onState',
        'openDisclaimer', 'refreshSetup', 'respondReflection', 'saveLogin', 'startSession',
    ].sort(byName));
    await api.action('start', undefined);
    await api.saveLogin('a@b.c', 'pw');
    assert.deepEqual(ipcCalls[0], ['invoke', 'ep:action', 'start', undefined]);
    assert.deepEqual(ipcCalls[1], ['invoke', 'ep:save-login', 'a@b.c', 'pw']);
    console.log('ok preload allowlist');

    // Renderer sources parse (Node's own syntax checker), and the page carries a
    // self-only CSP with no remote targets.
    for (const file of ['app/renderer/renderer.js', 'app/session.js', 'app/main.js', 'app/preload.js']) {
        execFileSync(process.execPath, ['--check', path.join(ROOT, file)]);
    }
    const html = fs.readFileSync(path.join(ROOT, 'app', 'renderer', 'index.html'), 'utf8');
    // The policy is a response header set by the main process (the page has no meta CSP).
    const { RENDERER_CSP } = require('../app/main');
    assert.doesNotMatch(html, /http-equiv="Content-Security-Policy"/);
    assert.match(RENDERER_CSP, /^default-src 'self'; script-src 'self'; /);
    assert.doesNotMatch(RENDERER_CSP.split('; ').find(d => d.startsWith('script-src')), /unsafe/);
    assert.equal(hasRemoteTarget(html), false);
    assert.equal(hasRemoteTarget('<img src=//evil.example/x.png>'), true);
    assert.equal(hasRemoteTarget('<img src="https&#x3a;//evil.example">'), true);
    assert.equal(hasRemoteTarget('<img src=" https://evil.example">'), true);
    assert.equal(hasRemoteTarget('<a href="&Tab;https://example.com">'), true);
    assert.equal(hasRemoteTarget('<img src="\\\\evil.example/x.png">'), true);
    assert.equal(hasRemoteTarget('<img srcset="local.png 1x, https://evil.example 2x">'), true);
    assert.equal(hasRemoteTarget('<img srcset="a\'b.png 1x, https://example.com/b.png 2x">'), true);
    assert.equal(hasRemoteTarget('<img srcset=a.png 1x, https://evil.example 2x>'), true);
    assert.equal(hasRemoteTarget('<meta http-equiv="refresh" content="0; URL=https://example.com">'), true);
    assert.equal(hasRemoteTarget('<meta http-equiv="refresh" content="0; url=local.html">'), false);
    assert.equal(hasRemoteTarget('<div style="background:url( \'https://evil.example/a.png\' )">'), true);
    assert.equal(hasRemoteTarget('<style>@import url("//evil.example/a.css");</style>'), true);
    assert.equal(hasRemoteTarget('<img src="icon.png" srcset="a.png 1x, b.png 2x">'), false);
    assert.equal(hasRemoteTarget('<img srcset="icons//a.png 1x, icons/b.png 2x">'), false);
    assert.equal(hasRemoteTarget('<a ping="icons/a.png https://evil.example/t">'), true);
    assert.equal(hasRemoteTarget('<a ping="a.html b.html">'), false);
    assert.equal(hasRemoteTarget('<img alt="a &quot; src=&quot;https://example.com">'), false);
    assert.equal(hasRemoteTarget('<p>Full text: https://github.com/404-Page-Found/EducationPerfected/blob/main/docs/disclaimer.md</p>'), false);
    assert.doesNotMatch(RENDERER_CSP, /https?:/);
    console.log('ok renderer sources and CSP');

    console.log('Desktop app shell wiring contract passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
