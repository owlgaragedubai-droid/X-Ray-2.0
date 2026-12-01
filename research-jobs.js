'use strict';

const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { normalizeMarketInput } = require('./market-intel');

class ResearchError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// Small, bounded queues suit the existing single-instance pilot. Public-company
// results are cached briefly in memory; user-entered market context is never put
// in that shared cache. Jobs disappear after a restart or their expiry time.
function createResearchJobs({ enrichCompany, enrichMarket, isValidInn, now = Date.now,
  maxActive = 2, maxWaiting = 10, maxJobs = 100, cacheTtlMs = 180000,
  jobTtlMs = 1800000, perClientLimit = 40, globalLimit = 160 } = {}) {
  const jobs = new Map(), companyCache = new Map(), inFlight = new Map();
  const budgets = new Map();
  const queue = [];
  const salt = randomBytes(24).toString('hex');
  let active = 0;

  function clientKey(req) {
    // Forwarded addresses are untrusted hints, never persisted. The independent
    // global budget and queue cap remain effective if a caller spoofs a header.
    const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',').pop().trim().slice(0, 100);
    const hint = forwarded || req.socket?.remoteAddress || 'unknown';
    return createHash('sha256').update(salt + hint).digest('hex');
  }

  function takeBudget(key) {
    const at = now(), hour = 3600000;
    for (const [k,v] of budgets) if (at - v.start >= hour) budgets.delete(k);
    const entries = [[key, perClientLimit], ['all', globalLimit]];
    for (const [k,limit] of entries) {
      const b = budgets.get(k);
      if (b && b.count >= limit) throw new ResearchError('Лимит тестовых исследований на час достигнут. Попробуйте позже.', 429);
    }
    if (budgets.size >= 2000 && !budgets.has(key)) throw new ResearchError('Сервис занят. Попробуйте позже.', 429);
    for (const [k] of entries) {
      const b = budgets.get(k) || { start: at, count: 0 };
      b.count++; budgets.set(k,b);
    }
  }

  function prune() {
    const at = now();
    for (const [id,j] of jobs) if (j.expiresAt < at && !['running','queued'].includes(j.status)) jobs.delete(id);
    for (const [key,v] of companyCache) if (v.expiresAt < at) companyCache.delete(key);
    while (jobs.size >= maxJobs) {
      const old = [...jobs.entries()].find(([,j]) => ['done','error'].includes(j.status));
      if (!old) break;
      jobs.delete(old[0]);
    }
    while (companyCache.size > 80) companyCache.delete(companyCache.keys().next().value);
  }

  function validateInn(value) {
    const inn = String(value || '').trim();
    if (!/^\d{10}(?:\d{2})?$/.test(inn) || /^0+$/.test(inn) || !isValidInn(inn)) {
      throw new ResearchError('Укажите ИНН из 10 или 12 цифр с корректной контрольной суммой.');
    }
    return inn;
  }

  async function getCompany(value, {timeoutMs=25000} = {}) {
    const inn = validateInn(value);
    prune();
    const cached = companyCache.get(inn);
    if (cached && cached.expiresAt > now()) return cached.value;
    if (inFlight.has(inn)) return inFlight.get(inn);
    const work = Promise.resolve().then(() => enrichCompany({ inn, timeoutMs })).then(value => {
      // Missing upstream data deserves a short retry window, not a long false
      // absence. Only this process holds the source responses.
      const useful = value?.dataQuality?.identityVerified || value?.sourceCoverage?.successful > 0;
      companyCache.set(inn, { value, expiresAt: now() + (useful ? cacheTtlMs : 30000) });
      prune();
      return value;
    }).finally(() => inFlight.delete(inn));
    inFlight.set(inn,work);
    return work;
  }

  function view(job) {
    if (!job) return null;
    const out = { id: job.id, kind: job.kind, status: job.status,
      createdAt: job.createdAt, expiresAt: new Date(job.expiresAt).toISOString() };
    if (job.status === 'queued') out.message = 'Исследование в очереди.';
    if (job.status === 'running') out.message = job.kind === 'company'
      ? 'Проверяем совпадение ИНН, источники и отчётные периоды.'
      : 'Проверяем доступные источники и сопоставимость компаний.';
    if (job.status === 'done') out.result = job.result;
    if (job.status === 'error') out.error = job.error;
    return out;
  }

  function pump() {
    while (active < maxActive && queue.length) {
      const job = queue.shift();
      active++; job.status = 'running';
      (async () => {
        try {
          const research = await getCompany(job.input.inn);
          job.result = job.kind === 'company' ? { research } : {
            market: await enrichMarket(job.input, { research, enrichCompany: ({inn}) => getCompany(inn,{timeoutMs:15000}) })
          };
          job.status = 'done';
        } catch(e) {
          job.status = 'error';
          job.error = e instanceof ResearchError ? e.message : 'Источники временно недоступны. Попробуйте повторить исследование позже.';
        } finally {
          job.expiresAt = now() + jobTtlMs;
          active--; pump();
        }
      })();
    }
  }

  function submit(body, key) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ResearchError('Некорректный запрос.');
    const inn = validateInn(body.inn);
    const kind = body.kind || 'company';
    if (!['company','market'].includes(kind)) throw new ResearchError('Неизвестный вид исследования.');
    const input = { inn };
    if (kind === 'market') {
      const clean = (v,max) => typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,max) : '';
      input.activity = clean(body.activity,240);
      input.territory = clean(body.territory,180);
      input.businessScope = clean(body.businessScope,30) || 'company';
      input.website = clean(body.website,250);
      if (!input.activity || !input.territory) throw new ResearchError('Укажите деятельность и фактическую территорию работы.');
      const list = Array.isArray(body.candidateInns) ? body.candidateInns : String(body.candidateInns || '').split(/[\s,;]+/);
      const unique = [...new Set(list.map(x => String(x).trim()).filter(Boolean))];
      if (unique.length > 5) throw new ResearchError('В тестовой версии можно сравнить до пяти компаний за одно исследование.');
      unique.forEach(validateInn);
      input.candidateInns = unique.filter(x => x !== inn);
      // Explicit market geography is preserved independently of registration.
      for (const field of ['regionCode','wordstatRegionId','latitude','longitude','radiusKm']) {
        if (body[field] !== undefined && body[field] !== null) input[field] = body[field];
      }
      try {
        if (input.regionCode && !/^\d{2}$/.test(String(input.regionCode))) throw new Error('Проверьте код региона регистрации.');
        const normalized = normalizeMarketInput(input);
        input.activity=normalized.activity; input.territory=normalized.territory;
        input.businessScope=normalized.businessScope; input.website=normalized.website;
        input.regionCode=normalized.regionCode; input.wordstatRegionId=normalized.wordstatRegionId;
        if(normalized.location) Object.assign(input,normalized.location);
      } catch(e) { throw new ResearchError(e.message || 'Проверьте параметры рынка.'); }
    }
    prune();
    if (active >= maxActive && queue.length >= maxWaiting) throw new ResearchError('Очередь исследований заполнена. Попробуйте через несколько минут.',503);
    if (jobs.size >= maxJobs) throw new ResearchError('Сервис занят. Попробуйте позже.',503);
    takeBudget(key);
    const job = { id: randomUUID(), kind, input, status:'queued', createdAt: new Date(now()).toISOString(), expiresAt:now()+jobTtlMs };
    jobs.set(job.id,job); queue.push(job); pump();
    return view(job);
  }

  function poll(id) {
    if (!/^[a-f0-9-]{36}$/.test(String(id))) return null;
    prune(); return view(jobs.get(id));
  }

  async function waitFor(id, timeoutMs=70000) {
    const start=Date.now();
    while(Date.now()-start<timeoutMs){
      const job=poll(id);
      if(!job) throw new ResearchError('Исследование истекло. Повторите запрос.',404);
      if(job.status==='done') return job.result;
      if(job.status==='error') throw new ResearchError(job.error,503);
      await new Promise(resolve=>setTimeout(resolve,250));
    }
    throw new ResearchError('Проверка ещё выполняется. Откройте страницу анализа BX для получения результата.',503);
  }

  function getForLead(id, inn) {
    prune();
    const job = jobs.get(String(id || ''));
    if (!job || job.status !== 'done' || job.input.inn !== inn) return null;
    return { id:job.id,createdAt:job.createdAt,kind:job.kind,context:job.input,...job.result };
  }

  return { submit, poll, waitFor, getCompany, clientKey, takeBudget, getForLead };
}

module.exports = { createResearchJobs, ResearchError };
