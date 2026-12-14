const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createContentHarness({
  readyState = 'interactive',
  url = 'https://www.google.com/search?q=example.com%20owner#dmf-run=run-1&dmf-query=0',
  enabled = true,
  showFloatingButton = true,
  allRuns = null
} = {}) {
  const parsedUrl = new URL(url);
  let currentReadyState = readyState;
  let now = 1000;
  let timerId = 0;
  const timers = new Map();
  const windowListeners = new Map();
  const runtimeMessages = [];
  let onMessageListener = null;
  const elementsById = new Map();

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

  const makeFakeEl = () => {
    const el = {
      _id: '',
      get id() { return this._id; },
      set id(v) { this._id = v; if (v) elementsById.set(v, this); },
      style: {},
      children: [],
      setAttribute: () => {},
      appendChild(child) {
        this.children.push(child);
        if (child?.id) elementsById.set(child.id, child);
        return child;
      },
      addEventListener: () => {},
      remove() {
        if (this._id) elementsById.delete(this._id);
      }
    };
    return el;
  };

  const document = {
    get readyState() { return currentReadyState; },
    body: {
      innerText: 'Alice Smith - CEO at Example',
      appendChild: child => { if (child?.id) elementsById.set(child.id, child); return child; },
      scrollHeight: 1200
    },
    head: { appendChild: child => { if (child?.id) elementsById.set(child.id, child); return child; } },
    documentElement: { appendChild: () => {} },
    getElementById: id => elementsById.get(id) || null,
    createElement: () => makeFakeEl(),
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
          enabled,
          showFloatingButton,
          queries: ['owner'],
          blacklist: [],
          decisionMakerRunState: runState,
          decisionMakerRuns: allRuns || { [runState.runId]: runState }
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
    elementsById,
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

test('content.js waits for page load plus a 1-second delay before extracting results', async () => {
  const h = createContentHarness({ readyState: 'interactive' });
  await new Promise(resolve => setImmediate(resolve));

  // Not yet loaded -> GOOGLE_RESULTS_READY must not be sent yet.
  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);

  // Page finishes loading -> must still wait 1000ms before extracting.
  h.fireLoad();
  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);

  h.flushTimersAt(1999);
  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);

  // After 1000ms post-load -> GOOGLE_RESULTS_READY fires with extracted profiles.
  h.flushTimersAt(2000);
  const readyMsg = h.runtimeMessages.find(m => m.msg.type === 'GOOGLE_RESULTS_READY');
  assert.ok(readyMsg, 'Expected GOOGLE_RESULTS_READY 1000ms after window load');
  assert.equal(readyMsg.time, 2000);
  assert.equal(readyMsg.msg.verificationRequired, false);
  assert.deepEqual([...readyMsg.msg.links], ['https://www.linkedin.com/in/alice-smith/']);
  assert.equal(readyMsg.msg.records.length, 1);
  assert.equal(readyMsg.msg.records[0].heading, 'Alice Smith - CEO at Example');
});

test('content.js waits 1 second before extracting when document.readyState is already complete', async () => {
  const h = createContentHarness({ readyState: 'complete' });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);
  h.flushTimersAt(2000);

  const readyMsg = h.runtimeMessages.find(m => m.msg.type === 'GOOGLE_RESULTS_READY');
  assert.ok(readyMsg, 'Expected GOOGLE_RESULTS_READY 1000ms after complete readyState');
  assert.equal(readyMsg.time, 2000);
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

test('content.js hides floating button when showFloatingButton=false without stopping Google search extraction', async () => {
  const h = createContentHarness({ readyState: 'complete', enabled: true, showFloatingButton: false });
  await new Promise(resolve => setImmediate(resolve));
  h.flushTimersAt(2000);

  assert.equal(h.elementsById.has('dmf-floating-toolbar'), false);
  assert.equal(h.elementsById.has('dmf-start-button'), false);
  const readyMsg = h.runtimeMessages.find(m => m.msg.type === 'GOOGLE_RESULTS_READY');
  assert.ok(readyMsg, 'Google search extraction must still run when only the floating button is hidden');
});

test('content.js hides floating button and stops Google search extraction when enabled=false', async () => {
  const h = createContentHarness({ readyState: 'complete', enabled: false, showFloatingButton: true });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.elementsById.has('dmf-floating-toolbar'), false);
  assert.equal(h.runtimeMessages.some(m => m.msg.type === 'GOOGLE_RESULTS_READY'), false);
});

test('content.js still shows Start Search on beta.com while a separate run is active on alpha.com', async () => {
  const h = createContentHarness({
    readyState: 'complete',
    url: 'https://www.beta.com/',
    enabled: true,
    showFloatingButton: true,
    allRuns: {
      'run-alpha': { running: true, runId: 'run-alpha', domain: 'alpha.com', phase: 'searching' }
    }
  });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.elementsById.has('dmf-start-button'), true);
  assert.equal(h.elementsById.has('dmf-stop-button'), false);
});

test('content.js sends CLOSE_ORCHESTRATOR_BRIDGE_TAB when bridge payload has alreadyClaimed=true', async () => {
  const parsedUrl = new URL('http://127.0.0.1:47832/dmf-bridge?jobId=job-dup');
  const runtimeMessages = [];
  const statusEl = { textContent: '' };
  const payloadEl = { textContent: JSON.stringify({ alreadyClaimed: true, jobId: 'job-dup' }) };
  const bridgeMeta = {};

  const context = vm.createContext({
    window: { addEventListener: () => {}, removeEventListener: () => {}, scrollTo: () => {} },
    document: {
      readyState: 'complete',
      body: { innerText: '', appendChild: () => {} },
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: id => (id === 'dmf-job-payload' ? payloadEl : (id === 'dmf-bridge-status' ? statusEl : null)),
      querySelector: sel => (sel.includes('dmf-orchestrator-bridge') ? bridgeMeta : null),
      querySelectorAll: () => [],
      createElement: () => ({ id: '', style: {}, setAttribute: () => {}, appendChild: () => {}, addEventListener: () => {}, remove: () => {} }),
      createElementNS: () => ({ setAttribute: () => {}, innerHTML: '' })
    },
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
    chrome: {
      storage: {
        local: { get: (_d, cb) => cb({ enabled: true, showFloatingButton: true, queries: ['owner'], blacklist: [], decisionMakerRunState: { running: false, phase: 'idle' }, decisionMakerRuns: {} }) },
        onChanged: { addListener: () => {} }
      },
      runtime: {
        sendMessage: async msg => { runtimeMessages.push(msg); return { closed: true }; },
        onMessage: { addListener: () => {} }
      }
    },
    Date,
    setTimeout,
    clearTimeout
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(runtimeMessages.some(m => m.type === 'CLOSE_ORCHESTRATOR_BRIDGE_TAB'), true);
  assert.equal(runtimeMessages.some(m => m.type === 'START_ORCHESTRATED_RUN'), false);
});

test('content.js RUN_AI_ANALYSIS types skill name, pastes data, submits without dropdown, and works repeatedly on a reused tab', async () => {
  const parsedUrl = new URL('https://chatgpt.com/g/g-custom');
  const runtimeMessages = [];
  let onMessageListener = null;
  let sendClicks = 0;

  const composer = {
    tagName: 'TEXTAREA',
    value: '',
    disabled: false,
    readOnly: false,
    isConnected: true,
    focus: () => {},
    click: () => {},
    setSelectionRange: () => {},
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 500, height: 60 }),
    closest: () => null,
    dispatchEvent: () => true
  };
  const sendButton = {
    disabled: false,
    isConnected: true,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 44, height: 36 }),
    closest: () => null,
    click: () => {
      sendClicks += 1;
      composer.value = '';
    }
  };

  let now = 1000;
  const timers = [];
  const HTMLTextAreaElement = {
    prototype: Object.defineProperty({}, 'value', {
      set(v) { this.value = v; },
      configurable: true
    })
  };
  const HTMLInputElement = { prototype: {} };

  const context = vm.createContext({
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
      scrollTo: () => {},
      getSelection: () => null
    },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }),
    document: {
      readyState: 'complete',
      activeElement: null,
      body: { innerText: '', appendChild: () => {} },
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: sel => {
        if (sel === '#prompt-textarea') return [composer];
        if (sel === 'button[data-testid="send-button"]') return [sendButton];
        return [];
      },
      createElement: () => ({ id: '', style: {}, setAttribute: () => {}, appendChild: () => {}, addEventListener: () => {}, remove: () => {} }),
      createElementNS: () => ({ setAttribute: () => {}, innerHTML: '' })
    },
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
    HTMLTextAreaElement,
    HTMLInputElement,
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    MouseEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    chrome: {
      storage: {
        local: { get: (_d, cb) => cb({ enabled: true, showFloatingButton: true, queries: ['owner'], blacklist: [], decisionMakerRunState: { running: false, phase: 'idle' }, decisionMakerRuns: {} }) },
        onChanged: { addListener: () => {} }
      },
      runtime: {
        sendMessage: async msg => {
          runtimeMessages.push(msg);
          if (msg.type === 'GET_AI_ANALYSIS_CONTEXT') return { active: false };
          return { ok: true };
        },
        onMessage: { addListener: fn => { onMessageListener = fn; } }
      }
    },
    Date: { now: () => now },
    setTimeout: (fn, delay = 0) => {
      const entry = { fn, delay };
      timers.push(entry);
      return entry;
    },
    clearTimeout: entry => {
      const idx = timers.indexOf(entry);
      if (idx >= 0) timers.splice(idx, 1);
    }
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));

  const drainAll = async () => {
    for (let step = 0; step < 200; step += 1) {
      await new Promise(resolve => setImmediate(resolve));
      if (!timers.length) break;
      const next = timers.shift();
      now += Math.max(next.delay || 0, 1);
      next.fn();
    }
  };

  let capturedBeforeSend = '';
  const origClick = sendButton.click;
  sendButton.click = () => {
    capturedBeforeSend = composer.value;
    origClick();
  };

  // First analysis on reused tab (req-1).
  const res1 = await new Promise(resolve => onMessageListener({
    type: 'RUN_AI_ANALYSIS',
    requestId: 'req-1',
    runId: 'run-1',
    skillName: '$lead-analyzer',
    dataText: 'Company: example.com\n\nprofile url,heading,title,description'
  }, {}, resolve));
  assert.equal(res1.accepted, true);
  await drainAll();

  assert.equal(sendClicks, 1);
  assert.equal(capturedBeforeSend, '$lead-analyzer\n\nCompany: example.com\n\nprofile url,heading,title,description');
  assert.equal(runtimeMessages.filter(m => m.type === 'AI_ANALYSIS_STATUS' && m.done).length, 1);

  // Duplicate delivery of req-1 is ignored.
  await new Promise(resolve => onMessageListener({
    type: 'RUN_AI_ANALYSIS',
    requestId: 'req-1',
    runId: 'run-1',
    skillName: '$lead-analyzer',
    dataText: 'Company: example.com'
  }, {}, resolve));
  await drainAll();
  assert.equal(sendClicks, 1);

  // Second analysis on the SAME reused tab with req-2 runs cleanly.
  await new Promise(resolve => onMessageListener({
    type: 'RUN_AI_ANALYSIS',
    requestId: 'req-2',
    runId: 'run-2',
    skillName: '$lead-analyzer',
    dataText: 'Company: second.com'
  }, {}, resolve));
  await drainAll();
  assert.equal(sendClicks, 2);
  assert.equal(capturedBeforeSend, '$lead-analyzer\n\nCompany: second.com');
});

test('content.js runs AI analysis on gemini.google.com without being blocked by Google Search detection', async () => {
  const parsedUrl = new URL('https://gemini.google.com/app');
  const runtimeMessages = [];
  let sendClicks = 0;

  let textContent = '';
  const composer = {
    tagName: 'DIV',
    get innerText() { return textContent; },
    get textContent() { return textContent; },
    get innerHTML() { return `<p>${textContent}</p>`; },
    disabled: false,
    readOnly: false,
    isConnected: true,
    childNodes: [],
    focus: () => {},
    click: () => {},
    contains: () => false,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 520, height: 48 }),
    closest: () => null,
    querySelector: () => null,
    appendChild: node => {
      textContent += node?.text || '\n';
      return node;
    },
    dispatchEvent: () => true
  };
  const sendButton = {
    disabled: false,
    isConnected: true,
    getAttribute: () => null,
    getBoundingClientRect: () => ({ width: 44, height: 36 }),
    closest: () => null,
    click: () => {
      sendClicks += 1;
    }
  };

  let now = 1000;
  const timers = [];

  const context = vm.createContext({
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
      scrollTo: () => {},
      getSelection: () => null
    },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' }),
    document: {
      readyState: 'complete',
      activeElement: null,
      body: { innerText: '', appendChild: () => {} },
      head: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: sel => {
        if (sel === 'rich-textarea [contenteditable="true"]' || sel === '.ql-editor[contenteditable="true"]') return [composer];
        if (sel === 'button.send-button') return [sendButton];
        return [];
      },
      createTextNode: t => ({ text: t }),
      createElement: () => ({ id: '', style: {}, setAttribute: () => {}, appendChild: () => {}, addEventListener: () => {}, remove: () => {} }),
      createElementNS: () => ({ setAttribute: () => {}, innerHTML: '' })
    },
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
    HTMLTextAreaElement: { prototype: {} },
    HTMLInputElement: { prototype: {} },
    KeyboardEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    MouseEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    Event: class { constructor(type, init) { this.type = type; Object.assign(this, init); } },
    chrome: {
      storage: {
        local: { get: (_d, cb) => cb({ enabled: true, showFloatingButton: true, queries: ['owner'], blacklist: [], decisionMakerRunState: { running: false, phase: 'idle' }, decisionMakerRuns: {} }) },
        onChanged: { addListener: () => {} }
      },
      runtime: {
        sendMessage: async msg => {
          runtimeMessages.push(msg);
          if (msg.type === 'GET_AI_ANALYSIS_CONTEXT') {
            return {
              active: true,
              requestId: 'gem-req-1',
              runId: 'run-gem-1',
              skillName: '@decision-makers',
              dataText: 'Company: example.com'
            };
          }
          return { ok: true };
        },
        onMessage: { addListener: () => {} }
      }
    },
    Date: { now: () => now },
    setTimeout: (fn, delay = 0) => {
      const entry = { fn, delay };
      timers.push(entry);
      return entry;
    },
    clearTimeout: entry => {
      const idx = timers.indexOf(entry);
      if (idx >= 0) timers.splice(idx, 1);
    }
  });

  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8'), context);
  for (let step = 0; step < 250; step += 1) {
    await new Promise(resolve => setImmediate(resolve));
    if (!timers.length) break;
    const next = timers.shift();
    now += Math.max(next.delay || 0, 1);
    next.fn();
  }

  assert.equal(runtimeMessages.some(m => m.type === 'GET_AI_ANALYSIS_CONTEXT'), true, 'gemini.google.com must request AI analysis context');
  assert.equal(textContent, '@decision-makers\n\nCompany: example.com');
  assert.equal(sendClicks, 1);
  assert.equal(runtimeMessages.some(m => m.type === 'AI_ANALYSIS_STATUS' && m.done), true);
});
