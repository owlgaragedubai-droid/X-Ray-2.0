'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { createTrafficAnalytics, moscowDay } = require('./traffic-analytics');

const at = new Date('2026-11-30T21:05:00Z');
const event = (extra = {}) => ({ event: 'page_view', path: '/company-check.html', is_test: false, token: randomUUID(), ...extra });

test('Moscow day and incomplete historical coverage are explicit', async () => {
  assert.equal(moscowDay('2026-11-30T20:59:59Z'), '2026-11-30');
  assert.equal(moscowDay('2026-11-30T21:00:00Z'), '2026-12-01');
  const analytics = createTrafficAnalytics(null, { now: () => at });
  await analytics.record(event({ at: '2020-01-01', timestamp: '2020-01-01' }));
  const report = await analytics.report({ days: 7 });
  assert.equal(report.storage, 'memory');
  assert.equal(report.persisted, false);
  assert.equal(report.completePeriod, false);
  assert.equal(report.byDay.at(-1).day, '2026-12-01');
  assert.equal(report.byDay.at(-1).events.page_view, 1);
  assert.equal(report.byDay[0].events, null);
  assert.equal(report.byDay[0].coverage, 'before_measurement');
  assert.match(report.warnings.join(' '), /неполная/);
});

test('unknown events, full URLs, personal paths and forged lead events are rejected', async () => {
  const analytics = createTrafficAnalytics(null, { now: () => at });
  for (const payload of [
    event({ event: 'anything' }),
    event({ path: '/company-check.html?inn=7707083893' }),
    event({ path: 'https://example.com/contact' }),
    event({ path: '/7707083893' }),
    event({ path: '/company-check.html#contact' }),
    event({ path: '/%63ontact' }),
    event({ is_test: 'false' }),
    event({ token: '7707083893' }),
    null
  ]) assert.equal((await analytics.record(payload)).ok, false);
  assert.equal((await analytics.record(event({ event: 'lead_created' }))).status, 403);
  assert.equal((await analytics.report()).totals.page_view, 0);
  const lead = await analytics.record(event({ event: 'lead_created', path: '/contact', token: 'BX-' + randomUUID() }), { trusted: true });
  assert.equal(lead.ok, true);
  assert.equal((await analytics.report()).totals.lead_created, 1);
});

test('duplicate event delivery is counted once, tests are separate, extra PII is discarded', async () => {
  const analytics = createTrafficAnalytics(null, { now: () => at });
  const payload = event({ inn: '7707083893', email: 'secret@example.org', ip: '192.0.2.1', userAgent: 'private-agent', referrer: 'https://secret.example/path' });
  await Promise.all([analytics.record(payload), analytics.record(payload)]);
  await analytics.record(event({ is_test: true }));
  let report = await analytics.report();
  assert.equal(report.totals.page_view, 1);
  assert.equal(report.testTotals.page_view, 1);
  const serialized = JSON.stringify(report);
  for (const value of ['7707083893', 'secret@example.org', '192.0.2.1', 'private-agent', 'secret.example', payload.token]) assert.ok(!serialized.includes(value));
  report = await analytics.report({ includeTests: true });
  assert.equal(report.totals.page_view, 2);
});

test('persistent writes contain only day, approved path, event and test flag', async () => {
  const calls = [];
  const rows = [];
  const pool = { query: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT value')) return { rows: [{ value: '2026-11-20T09:00:00Z' }] };
    if (sql.startsWith('INSERT INTO bx_traffic_daily')) rows.push({ day: params[0], path: params[1], event: params[2], is_test: params[3], event_count: '1' });
    if (sql.startsWith('SELECT day::text')) return { rows };
    return { rows: [] };
  } };
  const analytics = createTrafficAnalytics(pool, { now: () => at });
  assert.equal(await analytics.init(), true);
  const input = event({ inn: '7707083893', email: 'private@example.org' });
  assert.equal((await analytics.record(input)).ok, true);
  const write = calls.find(call => call.sql.startsWith('INSERT INTO bx_traffic_daily'));
  assert.deepEqual(write.params, ['2026-12-01', '/company-check.html', 'page_view', false]);
  assert.ok(!JSON.stringify(calls).includes(input.token));
  assert.ok(!JSON.stringify(calls).includes('7707083893'));
  const report = await analytics.report({ days: 7 });
  assert.equal(report.storage, 'postgres');
  assert.equal(report.completePeriod, true);
  assert.equal(report.totals.page_view, 1);
  assert.equal(report.byDay[0].events.page_view, 0);
});

test('database outage reports temporary memory, never a recovered historical week', async () => {
  const pool = { query: async () => { throw new Error('private database details'); } };
  const analytics = createTrafficAnalytics(pool, { now: () => at });
  await analytics.init();
  await analytics.record(event());
  const report = await analytics.report();
  assert.equal(report.storage, 'memory');
  assert.equal(report.totals.page_view, 1);
  assert.equal(report.completePeriod, false);
  assert.ok(!JSON.stringify(report).includes('private database details'));
});

const browserSource = fs.readFileSync(require.resolve('./public/traffic.js'), 'utf8');
function browser({ visibility = 'visible', search = '', store = new Map(), webdriver = false } = {}) {
  const requests = [];
  const docListeners = {};
  const winListeners = {};
  let clock = at.getTime();
  const sessionStorage = { getItem: key => store.get(key) || null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key) };
  const document = { visibilityState: visibility, addEventListener: (key, fn) => { docListeners[key] = fn; } };
  const window = { crypto: { randomUUID }, addEventListener: (key, fn) => { winListeners[key] = fn; } };
  const context = { window, document, sessionStorage, navigator: { webdriver }, location: { pathname: '/company-check.html', search }, URLSearchParams, Date: { now: () => clock },
    fetch: (url, options) => { requests.push({ url, options, body: JSON.parse(options.body) }); return Promise.resolve({ ok: true }); } };
  vm.runInNewContext(browserSource, context, { filename: 'traffic.js' });
  return { requests, window, document, docListeners, winListeners, store, advance: ms => { clock += ms; } };
}

test('browser counts visible pages only and sends no query, cookies or referrer', () => {
  const b = browser({ visibility: 'hidden', search: '?bx_test=1&inn=7707083893&email=private@example.org' });
  assert.equal(b.requests.length, 0);
  b.document.visibilityState = 'visible';
  b.docListeners.visibilitychange();
  assert.deepEqual(b.requests.map(x => x.body.event), ['session_start', 'page_view']);
  assert.equal(b.window.bxTrafficIsTest(), true);
  for (const request of b.requests) {
    assert.equal(request.body.path, '/company-check.html');
    assert.equal(request.body.is_test, true);
    assert.equal(request.options.credentials, 'omit');
    assert.equal(request.options.referrerPolicy, 'no-referrer');
    assert.ok(!JSON.stringify(request).includes('7707083893'));
    assert.ok(!JSON.stringify(request).includes('private@example.org'));
    assert.deepEqual(Object.keys(request.body).sort(), ['event', 'is_test', 'path', 'token']);
  }
  b.docListeners.visibilitychange();
  assert.equal(b.requests.filter(x => x.body.event === 'page_view').length, 1);
  assert.equal(b.window.bxTrack('lead_created'), false);
});

test('browser session restarts after 30 minutes and test mode can be disabled', () => {
  const store = new Map();
  const b = browser({ search: '?bx_test=1', store });
  b.window.bxTrack('company_start');
  assert.equal(b.requests.filter(x => x.body.event === 'session_start').length, 1);
  b.advance(31 * 60 * 1000);
  b.window.bxTrack('expert_click');
  assert.equal(b.requests.filter(x => x.body.event === 'session_start').length, 2);
  const disabled = browser({ search: '?bx_test=0', store });
  assert.equal(disabled.window.bxTrafficIsTest(), false);
  assert.ok(disabled.requests.every(x => x.body.is_test === false));
  assert.equal(store.get('bx_traffic_test'), '0');
});

test('known automated browser is excluded unless deliberately marked as a test', () => {
  assert.equal(browser({ webdriver: true }).requests.length, 0);
  const marked = browser({ webdriver: true, search: '?bx_test=1' });
  assert.equal(marked.requests.length, 2);
  assert.ok(marked.requests.every(x => x.body.is_test));
});
