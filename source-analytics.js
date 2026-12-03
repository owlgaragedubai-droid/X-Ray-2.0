'use strict';
const { cleanAttribution, publicPath } = require('./public/attribution');
const { moscowDay } = require('./traffic-analytics');
// Bounded aggregate dimensions only. No raw referrer, query, IP, contact,
// campaign or browser identifier enters this table. Detailed campaign label
// is retained only with an explicitly submitted contact, in the private lead.
function createSourceAnalytics(pool, { now = () => new Date() } = {}) {
  let ready = false, pending = null, measuredSince = null, lastAttempt = 0;
  let droppedEvents = 0;
  async function init() {
    if (ready) return true;
    if (!pool) return false;
    if (pending) return pending;
    if (lastAttempt && +new Date(now()) - lastAttempt < 30000) return false;
    lastAttempt = +new Date(now());
    pending = (async () => {
      try {
        await pool.query(`CREATE TABLE IF NOT EXISTS bx_sources_daily (
          day DATE NOT NULL, path TEXT NOT NULL, event TEXT NOT NULL,
          source TEXT NOT NULL, medium TEXT NOT NULL, is_test BOOLEAN NOT NULL,
          event_count BIGINT NOT NULL DEFAULT 0,
          PRIMARY KEY(day,path,event,source,medium,is_test))`);
        await pool.query('CREATE TABLE IF NOT EXISTS bx_source_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        await pool.query('INSERT INTO bx_source_meta (key,value) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', ['measured_since', new Date(now()).toISOString()]);
        const row = await pool.query('SELECT value FROM bx_source_meta WHERE key=$1', ['measured_since']);
        measuredSince = row.rows[0]?.value || new Date(now()).toISOString();
        ready = true;
        return true;
      } catch (_) { ready = false; return false; }
      finally { pending = null; }
    })();
    return pending;
  }
  async function record(input) {
    if (!input || !['page_view', 'session_start', 'expert_click', 'lead_created'].includes(input.event) || !publicPath(input.path)) return;
    if (!await init()) { droppedEvents++; return; }
    const a = cleanAttribution(input.attribution);
    try {
      await pool.query(`INSERT INTO bx_sources_daily(day,path,event,source,medium,is_test,event_count)
        VALUES($1::date,$2,$3,$4,$5,$6,1) ON CONFLICT(day,path,event,source,medium,is_test)
        DO UPDATE SET event_count=bx_sources_daily.event_count+1`,
      [moscowDay(now()), publicPath(input.path), input.event, a.source, a.medium, input.is_test === true]);
    } catch (_) { ready = false; droppedEvents++; }
  }
  async function report({ days = 7, includeTests = false } = {}) {
    const count = Math.max(1, Math.min(90, Math.floor(Number(days) || 7)));
    const today = moscowDay(now());
    const from = new Date(Date.parse(today + 'T00:00:00Z') - (count - 1) * 86400000).toISOString().slice(0, 10);
    const result = { status: 'unavailable', measuredSince, from, through: today, includesToday: true, rows: [], droppedEvents,
      note: 'Источник определяется по переданному браузером переходу или разрешённой метке. Это приблизительная атрибуция, не доказательство личности. Прямые переходы могут включать скрытый браузером источник. Данные не восстанавливаются задним числом.' };
    if (!await init()) return result;
    try {
      const data = await pool.query(`SELECT source,medium,event,SUM(event_count)::text AS count FROM bx_sources_daily
        WHERE day >= $1::date AND day <= $2::date AND ($3::boolean OR is_test=FALSE)
        GROUP BY source,medium,event ORDER BY source,medium,event`, [from, today, includeTests === true]);
      return { ...result, status: 'available', measuredSince, rows: data.rows.map(r => ({ source: cleanAttribution(r).source, medium: cleanAttribution(r).medium, event: r.event, count: Number(r.count) || 0 })) };
    } catch (_) { ready = false; return result; }
  }
  return { init, record, report };
}
module.exports = { createSourceAnalytics, cleanAttribution };
