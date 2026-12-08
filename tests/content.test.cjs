const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createContentHarness({ readyState = 'interactive', url = 'https://www.google.com/search?q=example.com%20owner#dmf-run=run-1&dmf-query=0' } = {}) {
  const parsedUrl = new URL(url);
  let currentReadyState = readyState;
  let now = 1000;
  let timerId = 0;
  const timers = new Map();
  const windowListeners = new Map();
  const runtimeMessages = [];
  let onMessageListener = null;

  const anchor = {
    href: 'https://www.linkedin.com/in/alice-smith/',
    querySelector: sel => (sel.includes('h3') ? { innerText: 'Alice Smith - CEO at Example', textContent: 'Alice Smith - CEO at Example' } : null),
    parentElement: {
      querySelector: sel => {
        if (sel.includes('h3')) return { innerText: 'Alice Smith - CEO at Example', textContent: 'Alice Smith - CEO at Example' };
        if (sel.includes('YrbPuc')) return { innerText: 'CEO · Example', textContent: 'CEO · Example' };
        if (sel.includes('VwiC3b')) return { innerText: 'Leading Example Inc.', textContent: 'Leading Example Inc.' };
        return null;
      },
      parentElement: null
    }
  };

  let formSubmitted = false;
  let searchInputValue = '';
  const searchForm = { querySelector: () => null };
  const searchInput = {
    tagName: 'TEXTAREA',
    value: '',
    focus: () => {},
    dispatchEvent: () => {},
    closest: () => searchForm
  };

  const document = {
    get readyState() { return currentReadyState; },
    body: { innerText: 'Alice Smith - CEO at Example', appendChild: () => {}, scrollHeight: 1200 },
    head: { appendChild: () => {} },
    documentElement: { appendChild: () => {} },
    getElementById: () => null,
    createElement: () => ({ id: '', style: {}, setAttribute: () => {}, appendChild: () => {}, addEventListener: () => {}, remove: () => {} }),
    createElementNS: () => ({ setAttribute: () => {}, innerHTML: '' }),
    querySelector: sel => {
      if (sel.includes('textarea[name="q"]')) return searchInput;
      if (sel.includes('form[action="/search"]')) return searchForm;
      return null;
    },
    querySelectorAll: sel => (sel === 'a[href]' ? [anchor] : [])
  };

  const windowObj = {
    addEventListener: (event, fn) => {
      if (!windowListeners.has(event)) windowListeners.set(event, new Set());
      windowListeners.get(event).add(fn);
    },
    removeEventListener: (event, fn) => {
      windowListeners.get(event)?.delete(fn);
    },
    scrollTo: () => {}
  };

  const runState = {
    running: true,
    runId: 'run-1',
    phase: 'searching',
    searchTabId: 42,
    searchTabIds: [42]
  };

  const chrome = {
    storage: {
      local: {
        get: (_defaults, cb) => cb({
          enabled: true,
          queries: ['owner'],
          blacklist: [],
          decisionMakerRunState: runState
        })
      },
      onChanged: { addListener: () => {} }
    },
    runtime: {
      sendMessage: async msg => {
        runtimeMessages.push({ msg, time: now });
        if (msg.type === 'GET_SEARCH_PAGE_CONTEXT') {
          return { activeSearch: true, tabId: 42, state: runState };
        }
        return { ok: true };
      },
      onMessage: { addListener: fn => { onMessageListener = fn; } }
    }
  };

  const HTMLTextAreaElement = {
    prototype: Object.defineProperty({}, 'value', {
      set(v) { searchInputValue = v; this.value = v; },
      configurable: true
    })
  };
  const HTMLInputElement = { prototype: {} };
  const HTMLFormElement = {
    prototype: {
      submit() { formSubmitted = true; }
    }
  };

  const context = vm.createContext({
    window: windowObj,
    document,
    location: {
      href: parsedUrl.href,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
      origin: parsedUrl.origin
    },
    URL,
    URLSearchParams,
    chrome,
    Date: { now: () => now },
    HTMLTextAreaElement,
    HTMLInputElement,
    HTMLFormElement,
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    setTimeout: (fn, delay = 0) => {
      const id = ++timerId;
      timers.set(id, { fn, delay, time: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id)
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), context);

  return {
    runtimeMessages,
    timers,
    get formSubmitted() { return formSubmitted; },
    get searchInputValue() { return searchInputValue; },
    setReadyState: next => { currentReadyState = next; },
    fireLoad: () => {
      currentReadyState = 'complete';
      for (const fn of [...(windowListeners.get('load') || [])]) {
        windowListeners.get('load').delete(fn);
        fn();
      }
    },
    sendRuntimeMessage: msg => new Promise(resolve => onMessageListener(msg, {}, resolve)),
    flushTimersAt: targetTime => {
      now = targetTime;
      for (const [id, timer] of [...timers]) {
        if (timer.time <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    }
  };
}

test('content.js waits only for page load and extracts immediately with zero post-load delay', async () => {
  const h = createContentHarness({ readyState: 'interactive' });
  await new Promise(resolve => setImmediate(resolve));

  // Not yet loaded -> GOOGLE_RESULTS_READY must not be sent yet.
  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);

  // Page finishes loading -> GOOGLE_RESULTS_READY fires immediately at the exact same timestamp (0ms extra wait).
  h.fireLoad();
  const readyMsg = h.runtimeMessages.find(m => m.msg.type === 'GOOGLE_RESULTS_READY');
  assert.ok(readyMsg, 'Expected GOOGLE_RESULTS_READY immediately on window load');
  assert.equal(readyMsg.time, 1000);
  assert.equal(readyMsg.msg.verificationRequired, false);
  assert.deepEqual([...readyMsg.msg.links], ['https://www.linkedin.com/in/alice-smith/']);
  assert.equal(readyMsg.msg.records.length, 1);
  assert.equal(readyMsg.msg.records[0].heading, 'Alice Smith - CEO at Example');
});

test('content.js extracts immediately when document.readyState is already complete', async () => {
  const h = createContentHarness({ readyState: 'complete' });
  await new Promise(resolve => setImmediate(resolve));

  const readyMsg = h.runtimeMessages.find(m => m.msg.type === 'GOOGLE_RESULTS_READY');
  assert.ok(readyMsg, 'Expected GOOGLE_RESULTS_READY immediately when already complete');
  assert.equal(readyMsg.time, 1000);
  assert.deepEqual([...readyMsg.msg.links], ['https://www.linkedin.com/in/alice-smith/']);
});

test('content.js RUN_NEXT_GOOGLE_QUERY submits search form on a 0ms timer without 100ms delay', async () => {
  const h = createContentHarness({ readyState: 'complete' });
  await new Promise(resolve => setImmediate(resolve));

  const res = await h.sendRuntimeMessage({ type: 'RUN_NEXT_GOOGLE_QUERY', queryText: 'example.com CEO' });
  assert.equal(res.ok, true);
  assert.equal(h.searchInputValue, 'example.com CEO');

  // Form submit is scheduled at 0ms delay so sendResponse flushes first.
  h.flushTimersAt(1000);
  assert.equal(h.formSubmitted, true);
});
