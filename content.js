(() => {
  const TOOLBAR_ID = 'dmf-floating-toolbar';
  const START_BUTTON_ID = 'dmf-start-button';
  const STOP_BUTTON_ID = 'dmf-stop-button';
  const PROSPECT_COUNT_ID = 'dmf-prospect-count';
  const STYLE_ID = 'dmf-floating-styles';
  const RUN_STATE_KEY = 'decisionMakerRunState';
  const RUNS_STORE_KEY = 'decisionMakerRuns';
  const DEFAULT_QUERIES = [
    '("Chief Marketing Officer" OR CMO)',
    '("Chief Marketing & Communications Officer" OR "Chief Marketing and Communications Officer")',
    '("VP of Marketing" OR "Vice President of Marketing")',
    '("Head of Marketing" OR "Head of Marketing & Communications" OR "Head of Marketing and Communications" OR "Head of Marketing Communications")',
    '("Marketing Director" OR "Director of Marketing" OR "Digital Marketing Director")',
    '("Marketing Manager" OR "Digital Marketing Manager" OR "Content Marketing Manager")',
    '(Founder OR "Co-Founder" OR Owner)',
    '(CEO OR "Chief Executive Officer" OR President)'
  ];
  let enabled = true;
  let showFloatingButton = true;
  let settings = { queries: [...DEFAULT_QUERIES], blacklist: [] };
  let runState = { running: false, phase: 'idle' };
  let allRuns = {};
  let googlePageReported = false;
  let googlePageProcessing = false;
  let searchPageTabId = null;
  let searchPageRunId = null;
  let searchPageKey = null;
  let activePollTrigger = null;
  let aiAutomationRunning = false;
  let lastHandledAiRequestId = null;

  function pageKeyFor(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return `${u.origin}${u.pathname}${u.search}`;
    } catch {
      return rawUrl;
    }
  }

  function canProcessGooglePage() {
    return enabled && runState.running === true && runState.runId === searchPageRunId && pageKeyFor(location.href) === searchPageKey &&
      ['searching', 'waiting-verification', 'paused'].includes(runState.phase) &&
      (runState.searchTabId === searchPageTabId || (runState.searchTabIds || []).includes(searchPageTabId));
  }

  const isGoogleSearchPage = () => /^(www\.)?google\.[a-z.]+$/i.test(location.hostname);
  const isAnyGoogleDomain = () => /(^|\.)google\./i.test(location.hostname);
  const isYouTubePage = () => location.hostname === 'youtube.com' || location.hostname.endsWith('.youtube.com');
  const isLinkedInPage = () => location.hostname === 'linkedin.com' || location.hostname.endsWith('.linkedin.com');
  const cleanDomain = () => location.hostname.replace(/^www\./i, '');

  function isBlacklisted() {
    const host = location.hostname.toLowerCase();
    return settings.blacklist.some(entry => {
      const value = String(entry).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
      return value && (host === value || host.endsWith(`.${value}`));
    });
  }

  function isOrchestratorBridgePage() {
    return (location.hostname === '127.0.0.1' || location.hostname === 'localhost') &&
      Boolean(document.querySelector('meta[name="dmf-orchestrator-bridge"][content="1"]'));
  }

  function getPageRun() {
    if (isGoogleSearchPage() && searchPageRunId) {
      return allRuns[searchPageRunId] || (runState?.runId === searchPageRunId ? runState : null);
    }
    const host = cleanDomain().toLowerCase();
    const activeRuns = Object.values(allRuns || {}).filter(r => r?.running === true);
    if (host) {
      const byDomain = activeRuns.find(r => String(r.domain || '').toLowerCase() === host);
      if (byDomain) return byDomain;
    }
    if (!Object.keys(allRuns || {}).length && runState?.running === true && host && String(runState.domain || '').toLowerCase() === host) {
      return runState;
    }
    return null;
  }

  function hasAnyActiveSearchRun() {
    const activePhases = ['searching', 'waiting-verification', 'paused'];
    if (Object.values(allRuns || {}).some(r => r?.running === true && activePhases.includes(r.phase))) {
      return true;
    }
    return runState?.running === true && activePhases.includes(runState.phase);
  }

  function canShowStartButton() {
    return enabled && showFloatingButton && !isAnyGoogleDomain() && !isYouTubePage() && !isLinkedInPage() && !isBlacklisted() && !isOrchestratorBridgePage();
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${TOOLBAR_ID} {
        position: fixed !important;
        right: 24px !important;
        bottom: 24px !important;
        z-index: 2147483647 !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-end !important;
        gap: 8px !important;
        pointer-events: auto !important;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif !important;
      }
      .dmf-pill-btn {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        gap: 8px !important;
        min-height: 40px !important;
        padding: 9px 16px !important;
        border-radius: 12px !important;
        font-family: inherit !important;
        font-size: 13px !important;
        font-weight: 600 !important;
        line-height: 1.2 !important;
        letter-spacing: -0.01em !important;
        cursor: pointer !important;
        white-space: nowrap !important;
        box-sizing: border-box !important;
        transition: transform 0.1s ease, background-color 0.14s ease, box-shadow 0.14s ease !important;
      }
      .dmf-pill-btn:active {
        transform: scale(0.98) !important;
      }
      .dmf-pill-btn:focus-visible {
        outline: 2px solid #58A6FF !important;
        outline-offset: 2px !important;
      }
      #${START_BUTTON_ID} {
        background: #0066D6 !important;
        color: #FFFFFF !important;
        border: 1px solid rgba(255, 255, 255, 0.22) !important;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.24) !important;
      }
      #${START_BUTTON_ID}:hover {
        background: #0074F0 !important;
      }
      #${PROSPECT_COUNT_ID} {
        min-height: 34px !important;
        padding: 7px 14px !important;
        background: rgba(24, 24, 28, 0.88) !important;
        -webkit-backdrop-filter: blur(20px) saturate(1.4) !important;
        backdrop-filter: blur(20px) saturate(1.4) !important;
        color: #F5F5F7 !important;
        border: 1px solid rgba(255, 255, 255, 0.16) !important;
        border-radius: 999px !important;
        font-variant-numeric: tabular-nums !important;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
      }
      #${PROSPECT_COUNT_ID}:hover {
        background: rgba(34, 34, 40, 0.94) !important;
      }
      #${STOP_BUTTON_ID} {
        background: #D93829 !important;
        color: #FFFFFF !important;
        border: 1px solid rgba(255, 255, 255, 0.18) !important;
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.18) !important;
      }
      #${STOP_BUTTON_ID}:hover {
        background: #E54535 !important;
      }
      @media (prefers-reduced-transparency: reduce) {
        #${PROSPECT_COUNT_ID} {
          background: #18181C !important;
          -webkit-backdrop-filter: none !important;
          backdrop-filter: none !important;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .dmf-pill-btn {
          transition: none !important;
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureToolbar() {
    ensureStyles();
    let toolbar = document.getElementById(TOOLBAR_ID);
    if (!toolbar) {
      toolbar = document.createElement('div');
      toolbar.id = TOOLBAR_ID;
      document.body.appendChild(toolbar);
    }
    return toolbar;
  }

  function makeIcon(pathMarkup) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = pathMarkup;
    return svg;
  }

  function makeButton(id, text, iconMarkup) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    button.className = 'dmf-pill-btn';
    if (iconMarkup) button.appendChild(makeIcon(iconMarkup));
    const span = document.createElement('span');
    span.textContent = text;
    button.appendChild(span);
    button.addEventListener('mousedown', event => {
      event.stopImmediatePropagation();
      event.stopPropagation();
    });
    return button;
  }

  function renderControls() {
    if (!document.body) return;
    document.getElementById(START_BUTTON_ID)?.remove();
    document.getElementById(STOP_BUTTON_ID)?.remove();
    document.getElementById(PROSPECT_COUNT_ID)?.remove();

    if (!enabled || !showFloatingButton) {
      document.getElementById(TOOLBAR_ID)?.remove();
      return;
    }

    const pageRun = getPageRun();
    if (pageRun?.running) {
      const uniqueCount = pageRun.profileLinks?.length || 0;
      const totalFound = pageRun.totalProfilesFound || 0;
      const countButton = makeButton(
        PROSPECT_COUNT_ID,
        `${uniqueCount}/${totalFound} saved · Log`,
        '<rect x="2.2" y="3" width="11.6" height="10" rx="2"></rect><path d="M5 7h6M5 9.8h4"></path>'
      );
      countButton.title = 'Open Log Window';
      countButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        chrome.runtime.sendMessage({ type: 'OPEN_MONITOR_WINDOW', runId: pageRun.runId });
      });
      ensureToolbar().appendChild(countButton);

      const stopButton = makeButton(
        STOP_BUTTON_ID,
        'Stop Search',
        '<rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none"></rect>'
      );
      stopButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        chrome.runtime.sendMessage({ type: 'STOP_SEARCH_RUN', runId: pageRun.runId });
      });
      ensureToolbar().appendChild(stopButton);
      return;
    }

    if (canShowStartButton()) {
      const startButton = makeButton(
        START_BUTTON_ID,
        'Start Search',
        '<circle cx="7" cy="7" r="4.5"></circle><path d="m10.5 10.5 3.3 3.3"></path>'
      );
      startButton.addEventListener('click', event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        const queries = settings.queries.map(value => String(value).trim()).filter(Boolean);
        if (!queries.length) return;
        chrome.runtime.sendMessage({ type: 'START_SEARCH_RUN', domain: cleanDomain(), queries });
      });
      ensureToolbar().appendChild(startButton);
    }

    const toolbar = document.getElementById(TOOLBAR_ID);
    if (toolbar && !toolbar.children.length) toolbar.remove();
  }

  function verificationRequired() {
    const text = document.body?.innerText || '';
    return location.pathname.startsWith('/sorry/') ||
      Boolean(document.querySelector('iframe[src*="recaptcha"], #captcha, [data-callback*="captcha"]')) ||
      /unusual traffic|verify you are human|not a robot/i.test(text);
  }

  function linkedInProfileUrl(rawHref) {
    try {
      const href = decodeURIComponent(String(rawHref || ''));
      const match = href.match(/linkedin\.com\/in\/([^/?#&\s"']+)/i);
      return match ? `https://www.linkedin.com/in/${match[1]}/` : null;
    } catch {
      return null;
    }
  }

  function cleanElementText(el) {
    if (!el) return '';
    return String(el.innerText || '').trim() || String(el.textContent || '').trim();
  }

  function collectGoogleRecords() {
    const records = [];
    for (const anchor of document.querySelectorAll('a[href]')) {
      const link = linkedInProfileUrl(anchor.href);
      if (!link) continue;
      const anchorHeading = anchor.querySelector?.('h3.LC20lb') || anchor.querySelector?.('h3');
      let container = anchor;
      let matched = false;
      for (let i = 0; i < 8 && container; i += 1) {
        const heading = anchorHeading || container.querySelector?.('h3.LC20lb') || container.querySelector?.('h3');
        const div1 = container.querySelector?.('div.YrbPuc');
        const div2 = container.querySelector?.('div.VwiC3b') ||
          container.querySelector?.('[data-sncf="1"] div.yXK7lf, [data-sncf="1"] > div:not(.YrbPuc)');
        if (div1 || div2) {
          records.push({
            link,
            heading: cleanElementText(heading),
            div1: cleanElementText(div1),
            div2: cleanElementText(div2)
          });
          matched = true;
          break;
        }
        container = container.parentElement;
      }
      if (!matched && anchorHeading) {
        records.push({
          link,
          heading: cleanElementText(anchorHeading),
          div1: '',
          div2: ''
        });
      }
    }
    return records;
  }

  function collectLinkedInProfiles() {
    // Search the complete document: Google may place results in different
    // containers (and dynamically move them while the page settles).
    return [...new Set([...document.querySelectorAll('a[href]')]
      .map(anchor => linkedInProfileUrl(anchor.href))
      .filter(Boolean))];
  }

  async function reportGooglePage() {
    if (!enabled || !isGoogleSearchPage() || googlePageReported || googlePageProcessing) return;
    const marker = new URLSearchParams(location.hash.slice(1));
    const hasMarker = Boolean(marker.get('dmf-run') && marker.has('dmf-query') && location.pathname === '/search');
    const activeGooglePage = hasAnyActiveSearchRun() &&
      (location.pathname === '/search' || location.pathname.startsWith('/sorry/'));
    if (!hasMarker && !activeGooglePage) return;
    googlePageProcessing = true;
    let context;
    try {
      context = await chrome.runtime.sendMessage({ type: 'GET_SEARCH_PAGE_CONTEXT', url: location.href });
    } catch {
      googlePageProcessing = false;
      return;
    }
    if (!context?.activeSearch || !enabled) {
      googlePageProcessing = false;
      return;
    }
    runState = context.state;
    searchPageTabId = context.tabId;
    searchPageRunId = context.state.runId;
    searchPageKey = pageKeyFor(location.href);
    const POST_LOAD_EXTRACTION_DELAY_MS = 1000;
    let reportedVerification = false;
    let pollTimer = null;
    let loadListenerAttached = false;
    let readyCompleteAt = null;
    const startedAt = Date.now();
    const detachLoadListener = () => {
      if (!loadListenerAttached) return;
      loadListenerAttached = false;
      window.removeEventListener('load', onLoad);
    };
    const sendResults = () => {
      if (!canProcessGooglePage() || googlePageReported) return;
      const needsVerification = verificationRequired();
      if (needsVerification) {
        if (!reportedVerification) {
          reportedVerification = true;
          chrome.runtime.sendMessage({
            type: 'GOOGLE_RESULTS_READY',
            verificationRequired: true,
            links: [],
            records: []
          });
        }
        if (!location.pathname.startsWith('/sorry/')) {
          clearTimeout(pollTimer);
          pollTimer = setTimeout(poll, 500);
        }
        return;
      }
      detachLoadListener();
      clearTimeout(pollTimer);
      googlePageReported = true;
      activePollTrigger = null;
      chrome.runtime.sendMessage({
        type: 'GOOGLE_RESULTS_READY',
        verificationRequired: false,
        links: collectLinkedInProfiles(),
        records: collectGoogleRecords()
      });
    };
    const onLoad = () => {
      loadListenerAttached = false;
      clearTimeout(pollTimer);
      poll();
    };
    const poll = () => {
      if (!canProcessGooglePage() || googlePageReported || !isGoogleSearchPage()) {
        detachLoadListener();
        clearTimeout(pollTimer);
        activePollTrigger = null;
        return;
      }
      if (runState.phase === 'paused') {
        clearTimeout(pollTimer);
        pollTimer = setTimeout(poll, 200);
        return;
      }
      if (verificationRequired()) return sendResults();
      if (document.readyState === 'complete' || Date.now() - startedAt >= 15000) {
        detachLoadListener();
        if (readyCompleteAt === null) {
          readyCompleteAt = Date.now();
        }
        const remainingMs = POST_LOAD_EXTRACTION_DELAY_MS - (Date.now() - readyCompleteAt);
        if (remainingMs <= 0) return sendResults();
        clearTimeout(pollTimer);
        pollTimer = setTimeout(poll, remainingMs);
        return;
      }
      if (!loadListenerAttached) {
        loadListenerAttached = true;
        window.addEventListener('load', onLoad, { once: true });
      }
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, 100);
    };
    activePollTrigger = () => {
      clearTimeout(pollTimer);
      poll();
    };
    poll();
  }

  function showFloatingNotice(id, text, timeoutMs) {
    document.getElementById(id)?.remove();
    const notice = document.createElement('div');
    notice.id = id;
    notice.setAttribute('role', 'status');
    notice.style.cssText = 'position:fixed!important;right:24px!important;bottom:24px!important;z-index:2147483647!important;display:flex!important;align-items:center!important;gap:8px!important;padding:11px 16px!important;background:rgba(24,24,28,0.92)!important;-webkit-backdrop-filter:blur(20px) saturate(1.4)!important;backdrop-filter:blur(20px) saturate(1.4)!important;color:#F5F5F7!important;border:1px solid rgba(255,255,255,0.16)!important;border-radius:12px!important;font:600 13px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif!important;box-shadow:0 10px 28px rgba(0,0,0,0.28)!important;';
    notice.textContent = text;
    document.body?.appendChild(notice);
    if (timeoutMs) setTimeout(() => notice.remove(), timeoutMs);
  }

  function showCompletionToast(state) {
    showFloatingNotice(
      'dmf-completion-toast',
      `Search complete — ${state.profileLinks?.length || 0}/${state.totalProfilesFound || 0} profiles saved`,
      3200
    );
  }

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function isElementVisible(el) {
    if (!el || el.closest?.(`#${TOOLBAR_ID}`)) return false;
    if (el.isConnected === false) return false;
    if (el.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.opacity === '0' ||
        style.pointerEvents === 'none'
      ) {
        return false;
      }
    }
    const rect = el.getBoundingClientRect?.();
    if (!rect) return true;
    return rect.width > 40 && rect.height > 16;
  }

  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();
    const visit = node => {
      if (!node || typeof node.querySelectorAll !== 'function') return;
      for (const el of node.querySelectorAll(selector)) {
        if (!seen.has(el)) {
          seen.add(el);
          results.push(el);
        }
      }
      if (results.length > 0) return;
      for (const host of node.querySelectorAll('*')) {
        if (host?.shadowRoot) visit(host.shadowRoot);
      }
    };
    visit(root);
    return results;
  }

  function findAiComposer() {
    const selectors = [
      '#prompt-textarea[contenteditable="true"]',
      '#prompt-textarea[contenteditable="plaintext-only"]',
      '#prompt-textarea',
      'div.ProseMirror[contenteditable="true"]',
      'rich-textarea [contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      '[data-testid*="composer" i] [contenteditable="true"]',
      '[data-testid*="composer" i] [contenteditable="plaintext-only"]',
      '[data-testid*="prompt" i] [contenteditable="true"]',
      '[data-testid*="prompt" i] [contenteditable="plaintext-only"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="plaintext-only"][role="textbox"]',
      'textarea[data-testid*="prompt" i]',
      'textarea[placeholder*="Ask" i]',
      'textarea[placeholder*="Message" i]',
      'textarea[placeholder*="Describe" i]',
      'textarea[placeholder*="Prompt" i]',
      'textarea[placeholder*="Send" i]',
      'textarea[placeholder*="Type" i]',
      'textarea[placeholder*="Chat" i]',
      'textarea[aria-label*="Message" i]',
      'textarea[aria-label*="Prompt" i]',
      'div[contenteditable="true"]:not([aria-hidden="true"])',
      'div[contenteditable="plaintext-only"]:not([aria-hidden="true"])',
      'textarea:not([readonly]):not([disabled])'
    ];
    for (const selector of selectors) {
      for (const el of queryAllDeep(selector)) {
        if (!el.disabled && !el.readOnly && isElementVisible(el)) return el;
      }
    }
    return null;
  }

  function resolveComposer(current) {
    if (current && current.isConnected !== false && !current.disabled && !current.readOnly && isElementVisible(current)) {
      return current;
    }
    return findAiComposer();
  }

  function getEditorText(el) {
    if (!el) return '';
    return 'value' in el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT')
      ? String(el.value || '')
      : String(el.innerText || el.textContent || '');
  }

  function isSelectionInside(el) {
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (!selection || !selection.rangeCount) return false;
    const node = selection.anchorNode;
    return Boolean(node && (node === el || el.contains?.(node)));
  }

  function focusEditorAtEnd(el, { click = false } = {}) {
    if (!el) return;
    const isAlreadyFocused = document.activeElement === el || Boolean(el.contains?.(document.activeElement));
    if (!isAlreadyFocused) el.focus?.();
    if (click) el.click?.();
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      const len = String(el.value || '').length;
      el.setSelectionRange?.(len, len);
      return;
    }
    const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
    if (selection && typeof document.createRange === 'function') {
      const range = document.createRange();
      const lastP = el.querySelector?.('p:last-of-type');
      const targetNode = lastP || el;
      if (targetNode.childNodes?.length === 1 && targetNode.firstChild?.nodeName === 'BR') {
        range.setStart(targetNode, 0);
        range.collapse(true);
      } else {
        range.selectNodeContents(targetNode);
        range.collapse(false);
      }
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function insertTextIntoEditor(el, text, { moveCaret = false } = {}) {
    if (!el) return false;
    const isInput = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
    const isFocused = document.activeElement === el || Boolean(el.contains?.(document.activeElement));
    if (moveCaret || !isFocused || (!isInput && !isSelectionInside(el))) {
      focusEditorAtEnd(el);
    }
    const beforeText = getEditorText(el);
    const beforeHtml = isInput ? '' : el.innerHTML;
    let inserted = false;
    if (typeof document.execCommand === 'function') {
      try {
        if (!isInput && text === '\n') {
          inserted = document.execCommand('insertLineBreak', false, null) ||
            document.execCommand('insertText', false, '\n');
        } else {
          inserted = document.execCommand('insertText', false, text);
        }
      } catch {
        inserted = false;
      }
    }
    if (inserted && (getEditorText(el) !== beforeText || (!isInput && el.innerHTML !== beforeHtml))) {
      return true;
    }

    if (isInput) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const nextVal = `${beforeText}${text}`;
      if (setter) setter.call(el, nextVal);
      else el.value = nextVal;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    try {
      el.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: text === '\n' ? 'insertLineBreak' : 'insertText',
        data: text === '\n' ? null : text
      }));
    } catch {
      // Ignore if InputEvent constructor doesn't support these options.
    }
    if (getEditorText(el) !== beforeText || el.innerHTML !== beforeHtml) {
      return true;
    }

    const target = el.querySelector?.('p:last-of-type') || el;
    if (text === '\n') {
      const p = document.createElement('p');
      p.appendChild(document.createElement('br'));
      el.appendChild(p);
    } else {
      target.appendChild(document.createTextNode(text));
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return true;
  }

  async function typeChar(el, ch) {
    const codePoint = ch.charCodeAt(0);
    const keyOpts = { key: ch, keyCode: codePoint, which: codePoint, bubbles: true, cancelable: true };
    el.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
    el.dispatchEvent(new KeyboardEvent('keypress', keyOpts));
    insertTextIntoEditor(el, ch);
    el.dispatchEvent(new KeyboardEvent('keyup', keyOpts));
  }

  async function pasteTextIntoEditor(el, dataText) {
    const target = resolveComposer(el);
    if (!target) return false;
    focusEditorAtEnd(target);
    const isInput = target.tagName === 'TEXTAREA' || target.tagName === 'INPUT';
    const beforeLen = getEditorText(target).length;
    const beforeHtml = isInput ? '' : target.innerHTML;
    try {
      if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
        const dt = new DataTransfer();
        dt.setData('text/plain', dataText);
        const pasteEvent = new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt
        });
        target.dispatchEvent(pasteEvent);
        await sleep(60);
      }
    } catch {
      // Fall back to direct text insertion below.
    }
    const activeTarget = resolveComposer(target) || target;
    if (getEditorText(activeTarget).length <= beforeLen && (isInput || activeTarget.innerHTML === beforeHtml)) {
      insertTextIntoEditor(activeTarget, dataText, { moveCaret: true });
    }
    return true;
  }

  function findVisibleSkillDropdown(composer) {
    const linkedIds = [
      composer?.getAttribute?.('aria-controls'),
      composer?.getAttribute?.('aria-owns')
    ].filter(Boolean);
    for (const id of linkedIds) {
      const linked = document.getElementById(id);
      if (linked && isElementVisible(linked)) return linked;
    }
    const containers = document.querySelectorAll(
      '[role="listbox"], [role="menu"], .cdk-overlay-container .cdk-overlay-pane, [data-radix-popper-content-wrapper], [data-floating-ui-portal], [data-popper-placement], .tippy-box, [data-testid*="mention" i], [data-testid*="skill" i]'
    );
    for (const el of containers) {
      if (isElementVisible(el)) return el;
    }
    return null;
  }

  function findSkillOption(skillName, composer) {
    const needle = String(skillName || '').trim().replace(/^[@$/]+/, '').toLowerCase();
    const candidates = [];
    const linkedIds = [
      composer?.getAttribute?.('aria-controls'),
      composer?.getAttribute?.('aria-owns')
    ].filter(Boolean);
    for (const id of linkedIds) {
      const linked = document.getElementById(id);
      if (linked && isElementVisible(linked)) {
        for (const el of linked.querySelectorAll('[role="option"], [role="menuitem"], li, button')) {
          if (isElementVisible(el) && !candidates.includes(el)) candidates.push(el);
        }
      }
    }
    const optionSelectors = [
      '[role="listbox"] [role="option"]',
      '[role="menu"] [role="menuitem"]',
      '[role="menu"] [role="menuitemradio"]',
      '[role="listbox"] li',
      '[role="menu"] li',
      '.cdk-overlay-container mat-option',
      '.cdk-overlay-container [role="option"]',
      '.cdk-overlay-container [role="menuitem"]',
      '.cdk-overlay-container button',
      '[data-radix-popper-content-wrapper] [role="option"]',
      '[data-radix-popper-content-wrapper] [role="menuitem"]',
      '[data-radix-popper-content-wrapper] button',
      '[data-floating-ui-portal] [role="option"]',
      '[data-floating-ui-portal] [role="menuitem"]',
      '[data-floating-ui-portal] button',
      '[data-popper-placement] [role="option"]',
      '[data-popper-placement] button',
      '.tippy-box [role="option"]',
      '.tippy-box button',
      '[data-testid*="mention" i] [role="option"]',
      '[data-testid*="mention" i] button',
      '[data-testid*="skill" i] [role="option"]',
      '[data-testid*="skill" i] button'
    ];
    for (const selector of optionSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (isElementVisible(el) && !candidates.includes(el)) candidates.push(el);
      }
    }
    if (!candidates.length) return null;
    if (needle) {
      const match = candidates.find(el => {
        const text = (el.innerText || el.textContent || '').trim().toLowerCase();
        return text === needle || text.includes(needle);
      });
      if (match) return match;
    }
    return candidates.find(el => el.getAttribute('aria-selected') === 'true' || el.hasAttribute('data-highlighted')) || candidates[0];
  }

  async function selectSkillFromDropdown(composer, skillName) {
    const deadline = Date.now() + 2500;
    let option = null;
    let dropdownDetected = false;
    while (Date.now() < deadline) {
      const activeComposer = resolveComposer(composer) || composer;
      option = findSkillOption(skillName, activeComposer);
      if (option) {
        dropdownDetected = true;
        break;
      }
      if (
        findVisibleSkillDropdown(activeComposer) ||
        activeComposer?.getAttribute?.('aria-expanded') === 'true' ||
        activeComposer?.getAttribute?.('aria-activedescendant')
      ) {
        dropdownDetected = true;
      }
      await sleep(100);
    }
    if (option) {
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      option.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      option.click();
      await sleep(300);
      return { selected: true, dropdownDetected: true };
    }
    const activeComposer = resolveComposer(composer) || composer;
    const dropdownOpen = Boolean(
      dropdownDetected ||
      findVisibleSkillDropdown(activeComposer) ||
      activeComposer?.getAttribute?.('aria-expanded') === 'true' ||
      activeComposer?.getAttribute?.('aria-activedescendant')
    );
    if (dropdownOpen && activeComposer) {
      // Some chat UIs expose the menu but not its options in the DOM. In that
      // case, use the menu's keyboard contract: highlight the first result and
      // press Enter to select it. This Enter is consumed by the open menu and
      // does not submit the chat message.
      const arrowDown = { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40, bubbles: true, cancelable: true };
      const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      activeComposer.dispatchEvent(new KeyboardEvent('keydown', arrowDown));
      activeComposer.dispatchEvent(new KeyboardEvent('keyup', arrowDown));
      activeComposer.dispatchEvent(new KeyboardEvent('keydown', enter));
      activeComposer.dispatchEvent(new KeyboardEvent('keypress', enter));
      activeComposer.dispatchEvent(new KeyboardEvent('keyup', enter));
      await sleep(300);
      return { selected: true, dropdownDetected: true };
    }
    return { selected: false, dropdownDetected: false };
  }

  function findSendButton(composer) {
    const scope = composer.closest?.('form') || composer.parentElement?.parentElement?.parentElement || document;
    const selectors = [
      'button[data-testid="send-button"]',
      'button.send-button',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Submit" i]',
      'button[type="submit"]'
    ];
    for (const root of [scope, document]) {
      for (const selector of selectors) {
        for (const btn of root.querySelectorAll(selector)) {
          if (!btn.disabled && btn.getAttribute('aria-disabled') !== 'true' && isElementVisible(btn)) {
            return btn;
          }
        }
      }
    }
    return null;
  }

  function triggerEnterAndSubmit(composer) {
    focusEditorAtEnd(composer);
    const enterInit = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    composer.dispatchEvent(new KeyboardEvent('keydown', enterInit));
    composer.dispatchEvent(new KeyboardEvent('keypress', enterInit));
    composer.dispatchEvent(new KeyboardEvent('keyup', enterInit));
  }

  async function waitForPageReady(maxWaitMs = 4000) {
    if (document.readyState === 'complete') return;
    await new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('load', finish);
        resolve();
      };
      const timer = setTimeout(finish, maxWaitMs);
      window.addEventListener('load', finish, { once: true });
    });
  }

  async function waitForStableComposer(timeoutMs = 20000) {
    await waitForPageReady(4000);
    const deadline = Date.now() + timeoutMs;
    let composer = null;
    while (Date.now() < deadline) {
      composer = findAiComposer();
      if (composer) {
        // Allow SPA hydration a brief window so we don't type into an SSR
        // placeholder element that gets immediately replaced.
        await sleep(350);
        const rechecked = findAiComposer();
        if (rechecked === composer && composer.isConnected !== false) {
          return composer;
        }
        composer = rechecked;
        if (composer && composer.isConnected !== false) {
          await sleep(250);
          return resolveComposer(composer);
        }
      }
      await sleep(250);
    }
    return null;
  }

  async function runAiAnalysisAutomation(directContext = null) {
    if (aiAutomationRunning || isGoogleSearchPage()) return;
    let context = directContext;
    if (!context) {
      try {
        context = await chrome.runtime.sendMessage({ type: 'GET_AI_ANALYSIS_CONTEXT', url: location.href });
      } catch {
        return;
      }
    }
    if (!context?.active) return;
    if (context.requestId && context.requestId === lastHandledAiRequestId) return;
    aiAutomationRunning = true;
    if (context.requestId) lastHandledAiRequestId = context.requestId;

    try {
      let composer = await waitForStableComposer(20000);

      if (!composer) {
        showFloatingNotice('dmf-ai-notice', 'AI chat input not found — collected data is ready on your clipboard.', 5000);
        chrome.runtime.sendMessage({
          type: 'AI_ANALYSIS_STATUS',
          runId: context.runId,
          failed: true,
          level: 'warning',
          message: 'Could not find chat input on AI page',
          detail: 'Paste the collected data manually from your clipboard.'
        }).catch(() => undefined);
        return;
      }

      const skillName = String(context.skillName || '').trim();
      const dataText = String(context.dataText || '');

      focusEditorAtEnd(composer, { click: true });
      await sleep(100);
      if (skillName) {
        // Type the configured skill character by character so mention/skill
        // autocomplete has a chance to render its dropdown.
        for (let i = 0; i < skillName.length; i += 1) {
          composer = resolveComposer(composer) || composer;
          const ch = skillName[i];
          await typeChar(composer, ch);
          if (i === 0 && /[@$/]/.test(ch)) {
            await sleep(350);
          } else if (ch === ' ') {
            await sleep(100);
          } else {
            await sleep(45);
          }
        }
        composer = resolveComposer(composer) || composer;
        await selectSkillFromDropdown(composer, skillName);
        composer = resolveComposer(composer) || composer;
        focusEditorAtEnd(composer);
        // Two line breaks leave a readable gap between the skill name and
        // the profile data before the message is submitted.
        insertTextIntoEditor(composer, '\n', { moveCaret: true });
        await sleep(60);
        composer = resolveComposer(composer) || composer;
        insertTextIntoEditor(composer, '\n', { moveCaret: true });
        await sleep(120);
      }

      if (dataText) {
        composer = resolveComposer(composer) || composer;
        await pasteTextIntoEditor(composer, dataText);
        await sleep(250);
      }

      composer = resolveComposer(composer) || composer;
      const preSubmitLen = getEditorText(composer).length;
      triggerEnterAndSubmit(composer);
      await sleep(200);

      composer = resolveComposer(composer) || composer;
      if (composer && getEditorText(composer).length >= preSubmitLen && preSubmitLen > 0) {
        const sendBtn = findSendButton(composer);
        sendBtn?.click();
      }

      chrome.runtime.sendMessage({
        type: 'AI_ANALYSIS_STATUS',
        runId: context.runId,
        done: true,
        level: 'success',
        message: skillName
          ? `Typed "${skillName}", pasted data, and pressed Enter`
          : 'Pasted data into AI chat and pressed Enter'
      }).catch(() => undefined);
    } finally {
      aiAutomationRunning = false;
    }
  }

  function runNextGoogleQueryInSearchBar(queryText) {
    const searchInput = document.querySelector('textarea[name="q"], input[name="q"]');
    if (!searchInput) return false;
    const prevKey = pageKeyFor(location.href);
    searchInput.focus();
    const proto = searchInput.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(searchInput, queryText);
    else searchInput.value = queryText;
    searchInput.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: queryText }));
    searchInput.dispatchEvent(new Event('change', { bubbles: true }));

    setTimeout(() => {
      const form = searchInput.closest('form') || document.querySelector('form[action="/search"]');
      const submitBtn = form?.querySelector('button[type="submit"], input[type="submit"], button[aria-label*="Search" i]');
      if (form) {
        try {
          HTMLFormElement.prototype.submit.call(form);
        } catch {
          if (submitBtn && isElementVisible(submitBtn)) submitBtn.click();
          else triggerEnterAndSubmit(searchInput);
        }
      } else if (submitBtn && isElementVisible(submitBtn)) {
        submitBtn.click();
      } else {
        triggerEnterAndSubmit(searchInput);
      }

      // If Google uses SPA navigation without reloading the page, watch for URL changes up to 8s.
      let checks = 0;
      const watchSpaNavigation = () => {
        if (pageKeyFor(location.href) !== prevKey) {
          googlePageReported = false;
          googlePageProcessing = false;
          reportGooglePage();
          return;
        }
        checks += 1;
        if (checks < 160) setTimeout(watchSpaNavigation, 50);
      };
      setTimeout(watchSpaNavigation, 50);
    }, 0);

    return true;
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'RUN_AI_ANALYSIS') {
      runAiAnalysisAutomation({
        active: true,
        requestId: message.requestId || null,
        runId: message.runId || null,
        skillName: message.skillName || '',
        dataText: message.dataText || ''
      });
      sendResponse({ ok: true, accepted: true });
      return;
    }
    if (message?.type === 'RUN_NEXT_GOOGLE_QUERY') {
      const ok = runNextGoogleQueryInSearchBar(String(message.queryText || ''));
      sendResponse({ ok });
      return;
    }
    if (message?.type === 'RESUME_GOOGLE_SEARCH') {
      if (message.state) runState = message.state;
      if (activePollTrigger && !googlePageReported) {
        activePollTrigger();
      } else {
        googlePageReported = false;
        googlePageProcessing = false;
        reportGooglePage();
      }
      sendResponse({ ok: true });
      return;
    }
    if (message?.type !== 'COPY_EXPORT_TEXT') return;
    navigator.clipboard.writeText(String(message.text || ''))
      .then(() => sendResponse({ copied: true }))
      .catch(error => sendResponse({ copied: false, error: String(error) }));
    return true;
  });

  async function maybeTriggerOrchestratedRun() {
    if (!isOrchestratorBridgePage()) return;
    const payloadEl = document.getElementById('dmf-job-payload');
    if (!payloadEl) return;
    let job;
    try {
      job = JSON.parse(payloadEl.textContent || '{}');
    } catch {
      return;
    }
    const statusEl = document.getElementById('dmf-bridge-status');
    if (job?.alreadyClaimed === true) {
      if (statusEl) statusEl.textContent = 'Job already started in background. Closing trigger tab…';
      chrome.runtime.sendMessage({ type: 'CLOSE_ORCHESTRATOR_BRIDGE_TAB', url: location.href }).catch(() => undefined);
      return;
    }
    if (!job?.jobId || !job?.domain || !job?.callbackUrl) return;
    if (statusEl) statusEl.textContent = 'Starting background search in Chrome…';
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'START_ORCHESTRATED_RUN',
        job
      });
      if (statusEl) {
        statusEl.textContent = res?.started
          ? 'Background search started. Closing trigger tab…'
          : `Could not start search: ${res?.error || 'unknown error'}`;
      }
    } catch (error) {
      if (statusEl) statusEl.textContent = `Extension error: ${String(error)}`;
    }
  }

  chrome.storage.local.get({
    enabled: true,
    showFloatingButton: true,
    queries: DEFAULT_QUERIES,
    blacklist: [],
    [RUN_STATE_KEY]: { running: false, phase: 'idle' },
    [RUNS_STORE_KEY]: {}
  }, result => {
    enabled = result.enabled !== false;
    showFloatingButton = result.showFloatingButton !== false;
    settings = {
      queries: Array.isArray(result.queries) && result.queries.length ? result.queries : [...DEFAULT_QUERIES],
      blacklist: Array.isArray(result.blacklist) ? result.blacklist : []
    };
    runState = result[RUN_STATE_KEY] || { running: false, phase: 'idle' };
    allRuns = result[RUNS_STORE_KEY] || {};
    renderControls();
    reportGooglePage();
    runAiAnalysisAutomation();
    maybeTriggerOrchestratedRun();
  });

  chrome.storage.onChanged.addListener(changes => {
    if (changes.enabled) {
      enabled = changes.enabled.newValue !== false;
      if (!enabled) googlePageReported = true;
    }
    if (changes.showFloatingButton) {
      showFloatingButton = changes.showFloatingButton.newValue !== false;
    }
    if (changes.queries) settings.queries = changes.queries.newValue?.length ? changes.queries.newValue : [...DEFAULT_QUERIES];
    if (changes.blacklist) settings.blacklist = changes.blacklist.newValue || [];
    if (changes[RUNS_STORE_KEY]) {
      const prevRun = searchPageRunId ? allRuns[searchPageRunId] : null;
      allRuns = changes[RUNS_STORE_KEY].newValue || {};
      if (searchPageRunId && allRuns[searchPageRunId]) {
        const nextRun = allRuns[searchPageRunId];
        runState = nextRun;
        if (prevRun?.phase === 'paused' && nextRun.phase === 'searching') {
          if (activePollTrigger && !googlePageReported) activePollTrigger();
          else if (!googlePageReported && !googlePageProcessing) reportGooglePage();
        }
      }
    }
    if (changes[RUN_STATE_KEY]) {
      const previous = runState;
      const nextPrimary = changes[RUN_STATE_KEY].newValue || { running: false, phase: 'idle' };
      if (!searchPageRunId || nextPrimary.runId === searchPageRunId) {
        runState = nextPrimary;
        if (previous.running && !runState.running && runState.phase === 'complete' && !runState.backgroundMode && (!runState.domain || runState.domain === cleanDomain())) {
          showCompletionToast(runState);
        }
        if (previous.phase === 'paused' && runState.phase === 'searching') {
          if (activePollTrigger && !googlePageReported) activePollTrigger();
          else if (!googlePageReported && !googlePageProcessing) reportGooglePage();
        }
      }
    }
    renderControls();
  });
})();
