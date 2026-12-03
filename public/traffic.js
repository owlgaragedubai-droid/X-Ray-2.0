(function () {
  'use strict';
  if (typeof window.bxTrack === 'function') return;
  var EVENTS = new Set(['page_view', 'session_start', 'company_start', 'company_ready', 'company_insufficient', 'market_start', 'market_ready', 'market_insufficient', 'expert_click']);
  var TEST_KEY = 'bx_traffic_test';
  var SESSION_KEY = 'bx_traffic_session';
  var SESSION_MS = 30 * 60 * 1000;
  var inMemorySession = null;
  var isTest = false;
  var pageSent = false;
  var lastActivityWrite = 0;
  var pending = [];

  function read(key) { try { return sessionStorage.getItem(key); } catch (_) { return null; } }
  function write(key, value) { try { sessionStorage.setItem(key, value); } catch (_) {} }
  function remove(key) { try { sessionStorage.removeItem(key); } catch (_) {} }
  var previousTest = read(TEST_KEY) === '1';
  var requestedTest = new URLSearchParams(location.search).get('bx_test');
  isTest = requestedTest === '1' ? true : requestedTest === '0' ? false : previousTest;
  if (requestedTest === '1' || requestedTest === '0') {
    write(TEST_KEY, isTest ? '1' : '0');
    if (previousTest !== isTest) remove(SESSION_KEY);
  }
  window.bxTrafficIsTest = function () { return isTest; };

  function nonce() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') return null;
    var bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    var hex = Array.from(bytes, function (n) { return n.toString(16).padStart(2, '0'); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }
  function enabled() {
    // This is a conservative browser signal, not proof that all bots are excluded.
    return !(navigator.webdriver && !isTest) && typeof fetch === 'function';
  }
  function send(event) {
    if (!enabled()) return;
    var token = nonce();
    if (!token) return;
    // Omit raw query, hash, referrer, identifiers and customer data. Attribution
    // is an allowlisted source label; it contains no raw referring URL.
    var path = location.pathname.replace(/\/+$/, '') || '/';
    fetch('/api/analytics/event', {
      method: 'POST', credentials: 'omit', keepalive: true,
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: event, path: path, is_test: isTest, token: token, attribution: typeof window.bxAttribution==='function'?window.bxAttribution():undefined })
    }).catch(function () {});
  }
  function getSession() {
    var stored = read(SESSION_KEY);
    if (stored) {
      try {
        var parsed = JSON.parse(stored);
        if (typeof parsed.lastActivity === 'number' && typeof parsed.id === 'string') return parsed;
      } catch (_) {}
    }
    return inMemorySession;
  }
  function touchSession(forceWrite) {
    var now = Date.now();
    var session = getSession();
    var expired = !session || now < session.lastActivity || now - session.lastActivity >= SESSION_MS;
    if (expired) {
      session = { id: nonce() || 'local', lastActivity: now };
      send('session_start');
    }
    if (expired || forceWrite || now - lastActivityWrite > 30000) {
      session.lastActivity = now;
      inMemorySession = session;
      write(SESSION_KEY, JSON.stringify(session));
      lastActivityWrite = now;
    }
    return expired;
  }

  window.bxTrack = function (event) {
    if (!EVENTS.has(event) || !enabled()) return false;
    if (document.visibilityState === 'hidden') {
      // Do not count background loads; retain only bounded, non-identifying events.
      if (event !== 'page_view' && event !== 'session_start' && pending.length < 20) pending.push(event);
      return false;
    }
    var newSession = touchSession(true);
    if (event === 'session_start') return newSession;
    send(event);
    return true;
  };

  function visible() {
    if (document.visibilityState === 'hidden' || !enabled()) return;
    if (!pageSent) { pageSent = true; window.bxTrack('page_view'); }
    var events = pending;
    pending = [];
    events.forEach(function (event) { window.bxTrack(event); });
  }
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) pageSent = false;
    visible();
  });
  ['pointerdown', 'keydown'].forEach(function (name) {
    document.addEventListener(name, function () {
      if (document.visibilityState !== 'hidden' && enabled()) touchSession(false);
    }, { passive: true });
  });
  visible();
})();
