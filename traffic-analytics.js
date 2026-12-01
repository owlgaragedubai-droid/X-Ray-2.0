'use strict';

// First-party event counts only. No visitor IDs, IPs, user agents, URLs,
// referrers, INNs or contact fields are written to analytics storage.
const EVENTS = Object.freeze([
  'page_view', 'session_start', 'company_start', 'company_ready',
  'company_insufficient', 'market_start', 'market_ready',
  'market_insufficient', 'expert_click', 'lead_created'
]);
const EVENT_SET = new Set(EVENTS);
const DEFAULT_PATHS = Object.freeze([
  '/', '/about', '/sergey-savinov', '/products', '/projects', '/board',
  '/methodology', '/tools', '/intelligence', '/contact', '/quick-scan',
  '/sample-report', '/portal-demo', '/company-check.html', '/xray',
  '/solutions/execution', '/solutions/operating-partner',
  '/projects/tarkett', '/projects/sssr', '/projects/nfs', '/projects/fiton',
  '/projects/bx'
]);
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEDUPE_TTL_MS = 30 * 60 * 1000;
const DEDUPE_LIMIT = 10000;
const MEMORY_ROW_LIMIT = 20000;
const DAY_MS = 86400000;

function moscowDay(date) {
  // Europe/Moscow has a fixed UTC+3 offset for all dates accepted here.
  return new Date(new Date(date).getTime() + 3 * 3600000).toISOString().slice(0, 10);
}
function dayShift(day, delta) {
  return new Date(Date.parse(day + 'T00:00:00Z') + delta * DAY_MS).toISOString().slice(0, 10);
}
function blankTotals() { return Object.fromEntries(EVENTS.map(event => [event, 0])); }
function safeCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), Number.MAX_SAFE_INTEGER) : 0;
}
function cleanPath(path, allowedPaths) {
  if (typeof path !== 'string' || path.length > 120 || /[?#%\s\\]/.test(path)) return null;
  const normalized = path === '/' ? '/' : path.replace(/\/+$/, '');
  return allowedPaths.has(normalized) ? normalized : null;
}

function createTrafficAnalytics(pool, options = {}) {
  const allowedPaths = new Set(DEFAULT_PATHS);
  for (const p of options.allowedPaths || []) {
    if (typeof p === 'string' && /^\/[a-z0-9/.-]*$/.test(p) && p.length <= 120) allowedPaths.add(p);
  }
  const now = typeof options.now === 'function' ? options.now : () => new Date();
  const bootedAt = new Date(now()).toISOString();
  let persistedSince = null;
  let ready = false;
  let initPromise = null;
  let lastInitAttempt = 0;
  let memorySince = null;
  let memoryTrimmed = false;
  const memory = new Map();
  const seen = new Map();

  async function init() {
    if (ready) return true;
    if (!pool || typeof pool.query !== 'function') return false;
    if (initPromise) return initPromise;
    lastInitAttempt = new Date(now()).getTime();
    initPromise = (async () => {
      try {
        await pool.query(`CREATE TABLE IF NOT EXISTS bx_traffic_daily (
          day DATE NOT NULL, path TEXT NOT NULL, event TEXT NOT NULL,
          is_test BOOLEAN NOT NULL DEFAULT FALSE,
          event_count BIGINT NOT NULL DEFAULT 0 CHECK (event_count >= 0),
          PRIMARY KEY (day, path, event, is_test)
        )`);
        await pool.query('CREATE TABLE IF NOT EXISTS bx_traffic_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        await pool.query('INSERT INTO bx_traffic_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', ['measured_since', bootedAt]);
        const result = await pool.query('SELECT value FROM bx_traffic_meta WHERE key=$1', ['measured_since']);
        const value = result.rows && result.rows[0] && result.rows[0].value;
        persistedSince = value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : bootedAt;
        ready = true;
        return true;
      } catch (_) {
        ready = false;
        return false;
      } finally { initPromise = null; }
    })();
    return initPromise;
  }

  async function ensureReady() {
    if (!ready && pool && (!lastInitAttempt || new Date(now()).getTime() - lastInitAttempt >= 30000)) await init();
    return ready;
  }

  function remember(token, at) {
    // Tokens are random event nonces, kept only in bounded process memory.
    // They never appear in SQL or the report and are not browser identities.
    for (const [key, time] of seen) {
      if (at - time < DEDUPE_TTL_MS) break;
      seen.delete(key);
    }
    if (seen.has(token)) return false;
    seen.set(token, at);
    while (seen.size > DEDUPE_LIMIT) seen.delete(seen.keys().next().value);
    return true;
  }

  function recordMemory(row, at) {
    if (!memorySince) memorySince = new Date(at).toISOString();
    const key = [row.day, row.path, row.event, Number(row.is_test)].join('|');
    const previous = memory.get(key);
    if (previous) previous.event_count += 1;
    else memory.set(key, { ...row, event_count: 1 });
    const earliest = dayShift(moscowDay(at), -89);
    for (const [k, item] of memory) if (item.day < earliest) { memory.delete(k); memoryTrimmed = true; }
    while (memory.size > MEMORY_ROW_LIMIT) { memory.delete(memory.keys().next().value); memoryTrimmed = true; }
  }

  async function record(input, { trusted = false } = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, status: 400, error: 'Недопустимое событие.' };
    const event = input.event;
    const path = cleanPath(input.path, allowedPaths);
    if (!EVENT_SET.has(event) || !path || (input.is_test !== undefined && typeof input.is_test !== 'boolean')) {
      return { ok: false, status: 400, error: 'Недопустимое событие.' };
    }
    if (event === 'lead_created' && !trusted) return { ok: false, status: 403, error: 'Это событие фиксируется сервером.' };
    const token = input.token;
    const validToken = typeof token === 'string' && (TOKEN.test(token) || (trusted && token.startsWith('BX-') && TOKEN.test(token.slice(3))));
    if ((!trusted || token !== undefined) && !validToken) {
      return { ok: false, status: 400, error: 'Недопустимый идентификатор события.' };
    }
    const timestamp = new Date(now()).getTime();
    if (token && !remember(token, timestamp)) return { ok: true, status: 202, duplicate: true };
    const row = { day: moscowDay(timestamp), path, event, is_test: input.is_test === true };
    if (await ensureReady()) {
      try {
        await pool.query(`INSERT INTO bx_traffic_daily (day,path,event,is_test,event_count)
          VALUES ($1::date,$2,$3,$4,1)
          ON CONFLICT (day,path,event,is_test)
          DO UPDATE SET event_count=bx_traffic_daily.event_count+1`,
        [row.day, row.path, row.event, row.is_test]);
        return { ok: true, status: 202 };
      } catch (_) { ready = false; }
    }
    recordMemory(row, timestamp);
    return { ok: true, status: 202 };
  }

  async function report({ days = 7, includeTests = false } = {}) {
    days = Number.isInteger(Number(days)) ? Math.max(1, Math.min(90, Number(days))) : 7;
    includeTests = includeTests === true;
    const generatedAt = new Date(now()).toISOString();
    const today = moscowDay(generatedAt);
    const from = dayShift(today, 1 - days);
    const until = dayShift(today, 1);
    let rows = [];
    let storage = 'memory';
    let measuredSince = memorySince || bootedAt;
    const warnings = [];
    if (await ensureReady()) {
      try {
        const result = await pool.query(`SELECT day::text AS day,path,event,is_test,event_count::text AS event_count
          FROM bx_traffic_daily WHERE day >= $1::date AND day < $2::date ORDER BY day,path,event,is_test`, [from, until]);
        rows = result.rows || [];
        storage = 'postgres';
        measuredSince = persistedSince || bootedAt;
      } catch (_) { ready = false; }
    }
    const localRows = [...memory.values()].filter(row => row.day >= from && row.day < until);
    if (storage === 'memory') {
      rows = localRows;
      warnings.push('Постоянное хранилище недоступно. Показаны только события, оставшиеся в памяти текущего процесса. После перезапуска они исчезнут; история за период неполная.');
    } else if (localRows.length) {
      warnings.push('Часть событий не записалась в постоянное хранилище. Они показаны отдельно и не добавлены к основным итогам, чтобы избежать двойного подсчёта.');
    }
    if (memoryTrimmed) warnings.push('Временное хранилище достигало лимита; часть временных событий недоступна.');
    warnings.push('Сеансы считаются в пределах вкладки браузера после 30 минут бездействия. Это не уникальные люди; разные вкладки могут учитываться отдельно.');
    warnings.push('Счётчик работает с момента подключения. Блокировщики, отключённый JavaScript, автоматизация и ошибки доставки событий могут влиять на полноту данных.');
    const measuredDay = moscowDay(measuredSince);
    const byDay = Array.from({ length: days }, (_, i) => {
      const day = dayShift(from, i);
      return { day, coverage: day < measuredDay ? 'before_measurement' : day === today || day === measuredDay ? 'partial' : 'measured', events: day < measuredDay ? null : blankTotals() };
    });
    const dailyIndex = new Map(byDay.map(row => [row.day, row]));
    const totals = blankTotals();
    const testTotals = blankTotals();
    const pathIndex = new Map();
    for (const row of rows) {
      if (!EVENT_SET.has(row.event) || !allowedPaths.has(row.path) || row.day < from || row.day >= until) continue;
      const count = safeCount(row.event_count);
      const isTest = row.is_test === true;
      if (isTest) testTotals[row.event] += count;
      if (isTest && !includeTests) continue;
      totals[row.event] += count;
      const daily = dailyIndex.get(row.day);
      if (daily && daily.events) daily.events[row.event] += count;
      if (!pathIndex.has(row.path)) pathIndex.set(row.path, { path: row.path, events: blankTotals() });
      pathIndex.get(row.path).events[row.event] += count;
    }
    const unpersisted = blankTotals();
    for (const row of localRows) if (includeTests || !row.is_test) unpersisted[row.event] += safeCount(row.event_count);
    return {
      ok: true, generatedAt, timezone: 'Europe/Moscow',
      period: { from, untilExclusive: until, days, includesToday: true },
      storage, persisted: storage === 'postgres', measuredSince,
      completePeriod: storage === 'postgres' && localRows.length === 0 && Date.parse(measuredSince) <= Date.parse(from + 'T00:00:00+03:00'),
      includeTests, totals, testTotals, byDay,
      byPath: [...pathIndex.values()].sort((a, b) => b.events.page_view - a.events.page_view || a.path.localeCompare(b.path)),
      unpersistedTotals: storage === 'postgres' ? unpersisted : null,
      warnings
    };
  }

  return { init, record, report };
}

module.exports = { createTrafficAnalytics, EVENTS, DEFAULT_PATHS, moscowDay };
