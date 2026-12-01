'use strict';

// Every company/amount in this module is supplied by a source or by the visitor.
// Provider credentials alone do not enable paid requests or data republication.
const { isValidInn } = require('./company-intel');
const { createHash } = require('crypto');

const VERSION = 'BX Market Evidence 1.0';
const MAX_CANDIDATES = 5;
const MAX_PROVIDER_ITEMS = 20;
const WORDSTAT_DOCUMENTED_CUTOFF = '2026-10-07';
const REGION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REGION_FAILURE_CACHE_TTL_MS = 60 * 1000;
const regionCatalogCache = new Map();
const REGION_SOURCE = Object.freeze({ key: 'wordstat_regions', name: 'Каталог регионов Яндекс Wordstat', url: 'https://aistudio.yandex.ru/ru/docs/search-api/api-ref/Wordstat/getRegionsTree' });
const SOURCES = Object.freeze({
  apifns: { key: 'apifns', name: 'API-ФНС — независимый поставщик данных', url: 'https://api-fns.ru/api_help' },
  dgis: { key: 'dgis', name: '2ГИС', url: 'https://docs.2gis.com/en/api/search/places/overview' },
  wordstat: { key: 'wordstat', name: 'Яндекс Wordstat', url: 'https://aistudio.yandex.ru/ru/docs/search-api/concepts/wordstat' },
  user: { key: 'user', name: 'Указано пользователем', url: null }
});

class MarketInputError extends Error {
  constructor(message) { super(message); this.name = 'MarketInputError'; this.code = 'INVALID_MARKET_INPUT'; }
}

function text(value, limit = 180) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}
function normalizedInn(value) {
  const inn = String(value == null ? '' : value).replace(/[\s-]/g, '');
  return /^(?:\d{10}|\d{12})$/.test(inn) && !/^0+$/.test(inn) && isValidInn(inn) ? inn : '';
}
function safeWebsite(value) {
  const raw = text(value, 2048);
  if (!raw) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw);
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !u.hostname.includes('.') ||
        /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u.hostname) ||
        /\.(localhost|local|internal)$/i.test(u.hostname) || u.hostname.includes(':')) throw new Error('invalid');
    u.hash = '';
    return u.href;
  } catch (_) { throw new MarketInputError('Укажите обычный публичный адрес сайта или оставьте поле пустым.'); }
}
function normalizeMarketInput(input = {}) {
  const inn = normalizedInn(input.inn);
  if (!inn) throw new MarketInputError('ИНН не прошёл проверку контрольной суммы.');
  const aliases = { company: 'company', entity: 'company', legal_entity: 'company', location: 'location', point: 'location', branch: 'location', group: 'group', network: 'group' };
  const rawScope = String(input.businessScope || 'company');
  const businessScope = aliases[rawScope];
  if (!businessScope) throw new MarketInputError('Выберите юридическое лицо, отдельную точку или группу компаний.');
  let candidates = input.candidateInns == null ? [] : input.candidateInns;
  if (typeof candidates === 'string') candidates = candidates.split(/[\s,;]+/).filter(Boolean);
  if (!Array.isArray(candidates)) throw new MarketInputError('Передайте ИНН компаний списком.');
  if (candidates.length > 30) throw new MarketInputError('Можно сравнить не более пяти компаний за один запрос.');
  const candidateInns = [];
  for (const value of candidates) {
    const candidate = normalizedInn(value);
    if (!candidate) throw new MarketInputError('Один из ИНН для сравнения некорректен. Проверьте все номера.');
    if (candidate !== inn && !candidateInns.includes(candidate)) candidateInns.push(candidate);
  }
  if (candidateInns.length > MAX_CANDIDATES) throw new MarketInputError('Можно сравнить не более пяти компаний за один запрос.');
  const regionCode = text(input.regionCode, 2);
  if (regionCode && !/^\d{2}$/.test(regionCode)) throw new MarketInputError('Неверный код региона.');
  const rawWordstatRegion = input.wordstatRegionId;
  const wordstatRegionId = rawWordstatRegion == null || rawWordstatRegion === '' ? null : Number(rawWordstatRegion);
  if (wordstatRegionId !== null && (!Number.isInteger(wordstatRegionId) || wordstatRegionId < 1 || wordstatRegionId > 10000000)) {
    throw new MarketInputError('Неверный регион поисковой статистики.');
  }
  let location = null;
  const hasCoordinates = input.latitude !== undefined || input.longitude !== undefined;
  if (hasCoordinates) {
    const lat = Number(input.latitude), lon = Number(input.longitude);
    const radiusKm = input.radiusKm == null ? 5 : Number(input.radiusKm);
    if (input.latitude === '' || input.longitude === '' || !Number.isFinite(lat) || !Number.isFinite(lon) ||
        lat < -90 || lat > 90 || lon < -180 || lon > 180 || !Number.isFinite(radiusKm) || radiusKm < 0.1 || radiusKm > 50) {
      throw new MarketInputError('Проверьте координаты и радиус поиска от 0,1 до 50 км.');
    }
    location = { latitude: lat, longitude: lon, radiusKm };
  }
  return {
    inn, activity: text(input.activity, 180), territory: text(input.territory, 180), businessScope,
    website: safeWebsite(input.website), candidateInns, regionCode, wordstatRegionId, location
  };
}

function enabled(value) { return String(value || '').toLowerCase() === 'true'; }
function providerConfig(env, key, enableKey, licenseKey, extra = true) {
  if (!enabled(env[enableKey])) return { status: env[key] ? 'disabled' : 'not_configured', enabled: false };
  if (!env[key] || !extra) return { status: 'not_configured', enabled: false };
  if (!enabled(env[licenseKey])) return { status: 'rights_not_confirmed', enabled: false };
  return { status: 'configured', enabled: true };
}
function getMarketCapabilities(env = process.env) {
  return {
    manualComparison: { status: 'available', maxCompanies: MAX_CANDIDATES, industries: 'all' },
    apifns: providerConfig(env, 'APIFNS_API_KEY', 'BX_APIFNS_ENABLED', 'BX_APIFNS_REUSE_APPROVED'),
    dgis: providerConfig(env, 'DGIS_API_KEY', 'BX_2GIS_ENABLED', 'BX_2GIS_REUSE_APPROVED'),
    wordstat: {
      ...providerConfig(env, 'YANDEX_SEARCH_API_KEY', 'BX_WORDSTAT_ENABLED', 'BX_WORDSTAT_REUSE_APPROVED', !!env.YANDEX_CLOUD_FOLDER_ID),
      documentedAvailableThrough: WORDSTAT_DOCUMENTED_CUTOFF
    }
  };
}
function makeProvider(source, config, note) {
  return { ...source, status: config.status, note, requests: 0, observedCount: null };
}
function providerFailure(provider, error) {
  provider.status = error && error.name === 'AbortError' ? 'timeout' : 'unavailable';
  // Never publish upstream URLs, keys, body text or exception messages.
  provider.note = provider.status === 'timeout' ? 'Источник не ответил вовремя. Результат не считается отсутствием компаний.' : 'Источник сейчас не предоставил проверяемый ответ. Это не означает отсутствия конкурентов.';
  provider.observedCount = null;
}
async function requestJson(fetchImpl, url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal, redirect: 'error' });
    if (!response.ok) throw new Error('Provider request failed');
    const limit = 1024 * 1024;
    if (Number(response.headers && response.headers.get('content-length')) > limit) throw new Error('Response too large');
    let raw = '';
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let total = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          total += part.value.byteLength;
          if (total > limit) { controller.abort(); throw new Error('Response too large'); }
          raw += decoder.decode(part.value, { stream: true });
        }
        raw += decoder.decode();
      } finally { reader.releaseLock(); }
    } else {
      raw = await response.text();
      if (Buffer.byteLength(raw, 'utf8') > limit) throw new Error('Response too large');
    }
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') throw new Error('Invalid response');
    return data;
  } finally { clearTimeout(timeout); }
}

function flattenRegions(raw) {
  if (!raw || !Array.isArray(raw.regions)) throw new Error('Invalid region catalog');
  const regions = new Map();
  const queue = raw.regions.map(node => ({ node, parentId: null, names: [], depth: 0 })).reverse();
  let examined = 0;
  while (queue.length) {
    if (++examined > 20000) throw new Error('Region catalog too large');
    const { node, parentId, names, depth } = queue.pop();
    if (!node || typeof node !== 'object' || depth > 20) continue;
    const idText = String(node.id == null ? '' : node.id);
    const parsedId = /^\d{1,8}$/.test(idText) ? Number(idText) : NaN;
    const id = Number.isInteger(parsedId) && parsedId > 0 && parsedId <= 10000000 ? parsedId : null;
    const label = text(node.label || node.name, 180);
    const pathNames = label ? [...names, label] : names;
    if (id !== null && label) {
      const previous = regions.get(id);
      if (!previous) {
        regions.set(id, { id, label, name: label, path: pathNames.join(' / '), parentId, depth, selectable: true, sourceLabels: [label] });
      } else if (!previous.sourceLabels.includes(label)) {
        // Conflicting labels for one code cannot silently become a narrower city.
        previous.sourceLabels.push(label);
        previous.selectable = false;
      }
    }
    if (Array.isArray(node.children)) {
      for (let i = node.children.length - 1; i >= 0; i--) queue.push({ node: node.children[i], parentId: id || parentId, names: pathNames, depth: depth + 1 });
    }
  }
  const result = [...regions.values()];
  if (!result.some(x => x.selectable)) throw new Error('No usable regions');
  return result;
}

async function fetchMarketRegions(options = {}) {
  const env = options.env || process.env;
  const config = getMarketCapabilities(env).wordstat;
  const nowValue = typeof options.now === 'function' ? options.now() : options.now || new Date();
  const now = new Date(nowValue);
  const timestamp = now.getTime();
  if (!Number.isFinite(timestamp)) throw new Error('Invalid clock');
  const base = { status: config.status, regions: [], source: REGION_SOURCE, retrievedAt: null, expiresAt: null, fromCache: false, requests: 0,
    note: 'Каталог регионов поисковой статистики пока недоступен. Выбор региона будет доступен после подключения источника.' };
  if (!config.enabled) return base;
  const cacheKey = createHash('sha256').update(env.YANDEX_SEARCH_API_KEY + '\0' + env.YANDEX_CLOUD_FOLDER_ID).digest('hex');
  const cached = regionCatalogCache.get(cacheKey);
  if (cached && cached.pending) return { ...await cached.pending, fromCache: true, requests: 0 };
  if (cached && cached.value && cached.expiresAt > timestamp) return { ...cached.value, fromCache: true, requests: 0 };
  const entry = {};
  const work = (async () => {
    let value;
    try {
      const raw = await requestJson(options.fetchImpl || globalThis.fetch, 'https://searchapi.api.cloud.yandex.net/v2/wordstat/getRegionsTree', {
        method: 'POST', headers: { Authorization: 'Api-Key ' + env.YANDEX_SEARCH_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ folderId: env.YANDEX_CLOUD_FOLDER_ID })
      });
      const regions = flattenRegions(raw);
      value = { ...base, status: 'available', regions, retrievedAt: now.toISOString(), expiresAt: new Date(timestamp + REGION_CACHE_TTL_MS).toISOString(), requests: 1,
        note: 'Выберите регион из официального каталога. Территория статистики определяется выбранным кодом, а не адресом регистрации компании.' };
    } catch (error) {
      value = { ...base, status: error && error.name === 'AbortError' ? 'timeout' : 'unavailable', requests: 1,
        expiresAt: new Date(timestamp + REGION_FAILURE_CACHE_TTL_MS).toISOString(),
        note: 'Сейчас не удалось получить проверенный каталог регионов. Поисковая статистика без подтверждённого региона не запрашивается.' };
    }
    entry.value = value;
    entry.expiresAt = Date.parse(value.expiresAt);
    entry.pending = null;
    return value;
  })();
  entry.pending = work;
  regionCatalogCache.set(cacheKey, entry);
  if (regionCatalogCache.size > 8) regionCatalogCache.delete(regionCatalogCache.keys().next().value);
  return work;
}

function okvedCode(research) {
  const ev = research && research.evidence && research.evidence.okved;
  if (!ev || ev.status !== 'verified' || ev.entityInn !== research.inn || !ev.source || !ev.source.url) return '';
  const m = String(ev.value || '').match(/^\s*(\d{2}(?:\.\d{1,2}){0,2})(?:\s|$)/);
  return m ? m[1] : '';
}
function hasConfirmedIdentity(research, inn) {
  if (!research || research.inn !== inn) return false;
  const ev = research.evidence && research.evidence.inn;
  return !!(research.dataQuality && research.dataQuality.identityVerified && ev && ev.status === 'verified' &&
    ev.entityInn === inn && String(ev.value) === inn);
}
function usableEvidence(ev, inn, year, value) {
  return !!(ev && ev.status === 'verified' && ev.entityInn === inn && ev.unit === 'RUB' &&
    Number.isInteger(ev.reportingYear) && ev.reportingYear === year && Number.isFinite(ev.value) &&
    ev.value === value && ev.source && ev.source.key && ev.source.url);
}
function snapshots(research, inn) {
  if (!hasConfirmedIdentity(research, inn)) return [];
  let raw = Array.isArray(research.financialHistory) ? [...research.financialHistory] : [];
  if (research.financialSnapshot) raw.push(research.financialSnapshot);
  const e = research.evidence || {};
  if (e.revenue && e.revenue.reportingYear) {
    raw.push({ year: e.revenue.reportingYear, inn, metrics: { revenue: e.revenue.value, netProfit: e.netProfit && e.netProfit.value }, evidence: e, source: e.revenue.source });
  }
  const years = new Set();
  return raw.filter(s => {
    if (!s || s.inn !== inn || !Number.isInteger(s.year) || s.year < 1990 || s.year > new Date().getUTCFullYear() || years.has(s.year)) return false;
    const metrics = s.metrics || {};
    if (!usableEvidence(s.evidence && s.evidence.revenue, inn, s.year, metrics.revenue)) return false;
    years.add(s.year); return true;
  }).sort((a, b) => b.year - a.year);
}
function comparableIndustry(left, right) {
  const a = okvedCode(left).replace(/\./g, ''), b = okvedCode(right).replace(/\./g, '');
  if (a.length < 3 || b.length < 3) return { matched: false, reason: 'Недостаточно точных сведений о деятельности.' };
  const length = Math.min(4, a.length, b.length);
  if (a.slice(0, length) !== b.slice(0, length)) return { matched: false, reason: 'Заявленные виды деятельности различаются; одного близкого оборота недостаточно.' };
  return { matched: true, reason: 'Совпадает группа заявленной деятельности. Реальный продукт и бизнес-модель требуют проверки.' };
}
function compareFinancials(subject, candidate, context) {
  const no = reason => ({ status: 'not_comparable', year: null, subjectRevenue: null, candidateRevenue: null, revenueRatio: null, reason, limitations: [] });
  if (context.businessScope !== 'company') return no('Данные относятся к юридическим лицам. Для отдельной точки или группы компаний требуется соответствующая отчётность.');
  if (!hasConfirmedIdentity(subject, context.inn) || !hasConfirmedIdentity(candidate, candidate && candidate.inn)) return no('Нет подтверждённого соответствия юридического лица и ИНН.');
  if (/недействующ|ликвид|прекращ/i.test((subject.profile || {}).status || '') || /недействующ|ликвид|прекращ/i.test((candidate.profile || {}).status || '')) return no('Одна из организаций недействующая; текущая операционная сопоставимость не подтверждена.');
  const subjectSnapshots = snapshots(subject, context.inn), candidateSnapshots = snapshots(candidate, candidate.inn);
  const left = subjectSnapshots.find(s => candidateSnapshots.some(c => c.year === s.year));
  if (!left) return no('Нет подтверждённой выручки обеих компаний за один и тот же год.');
  const right = candidateSnapshots.find(s => s.year === left.year);
  if (left.metrics.revenue <= 0 || right.metrics.revenue < 0) return no('Для сопоставления масштаба нужна положительная выручка исследуемой компании и неотрицательная выручка аналога.');
  const revenueRatio = right.metrics.revenue / left.metrics.revenue;
  const industry = comparableIndustry(subject, candidate);
  const sameSize = revenueRatio >= 0.5 && revenueRatio <= 2;
  const matched = industry.matched && sameSize;
  const rightProfit = right.metrics.netProfit;
  const leftProfit = left.metrics.netProfit;
  const candidateMargin = usableEvidence(right.evidence && right.evidence.netProfit, candidate.inn, right.year, rightProfit) &&
    right.evidence.netProfit.source.key === right.evidence.revenue.source.key && right.metrics.revenue > 0 ? rightProfit / right.metrics.revenue : null;
  const subjectMargin = usableEvidence(left.evidence && left.evidence.netProfit, context.inn, left.year, leftProfit) &&
    left.evidence.netProfit.source.key === left.evidence.revenue.source.key ? leftProfit / left.metrics.revenue : null;
  return {
    status: matched ? 'comparable' : 'not_comparable', year: left.year,
    subjectRevenue: left.metrics.revenue, candidateRevenue: right.metrics.revenue, revenueRatio,
    candidateNetMargin: candidateMargin, subjectNetMargin: subjectMargin,
    reason: !industry.matched ? industry.reason : !sameSize ? 'Выручка за общий год выходит за стартовый диапазон от 0,5 до 2 размеров исследуемой компании.' : industry.reason,
    evidence: { subjectRevenue: left.evidence.revenue, candidateRevenue: right.evidence.revenue },
    limitations: ['Сравниваются юридические лица за одинаковый отчётный год.', 'Количество объектов, бизнес-модель и фактические продукты могут различаться.', 'Выручка по отчётности не отражает текущие продажи в реальном времени.']
  };
}

async function discoverRegistry(context, research, deps, provider) {
  const code = okvedCode(research);
  if (!hasConfirmedIdentity(research, context.inn) || !code) {
    provider.status = 'needs_profile'; provider.note = 'Для отбора аналогов нужен подтверждённый профиль компании и вид деятельности.'; return [];
  }
  const filters = ['active', 'okved' + code];
  if (context.regionCode) filters.push('region' + context.regionCode);
  const revenue = research.evidence && research.evidence.revenue;
  if (context.businessScope === 'company' && revenue && usableEvidence(revenue, context.inn, revenue.reportingYear, revenue.value) && revenue.value > 0) {
    filters.push('vyruchka>' + Math.floor(revenue.value * 0.5 / 1000) + '<' + Math.ceil(revenue.value * 2 / 1000));
  }
  const body = new URLSearchParams({ q: 'any', page: '1', filter: filters.join('+'), key: deps.env.APIFNS_API_KEY });
  provider.requests++;
  const data = await requestJson(deps.fetchImpl, 'https://api-fns.ru/api/search', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: body.toString() });
  if (data.error || !Array.isArray(data.items)) throw new Error('Invalid registry result');
  const result = [];
  for (const item of data.items.slice(0, 100)) {
    const record = item && (item['ЮЛ'] || item['ИП']);
    if (!record) continue;
    const inn = normalizedInn(record['ИНН'] || record['ИННФЛ']);
    if (!inn || inn === context.inn || result.some(c => c.inn === inn)) continue;
    result.push({
      inn, name: text(record['НаимСокрЮЛ'] || record['НаимПолнЮЛ'] || record['ФИОПолн'], 250),
      sourceType: 'registry', source: SOURCES.apifns,
      address: text(record['АдресПолн'], 300), category: text(record['ОснВидДеят'], 250),
      reasons: ['Найден по коду заявленной деятельности. Финансовая сопоставимость проверяется отдельно.'],
      evidence: { discovery: { status: 'observed', source: SOURCES.apifns, retrievedAt: deps.retrievedAt, queryBasis: { okved: code, registeredRegionCode: context.regionCode || null } } }
    });
    if (result.length >= MAX_PROVIDER_ITEMS) break;
  }
  provider.status = result.length ? 'available' : 'no_results';
  provider.note = 'Проверена одна ограниченная выборка по заявленной деятельности; это не полный перечень рынка. Адрес регистрации не доказывает территорию продаж.';
  provider.observedCount = result.length;
  return result;
}

function innFromItin(value) {
  if (Array.isArray(value)) return value.map(normalizedInn).find(Boolean) || '';
  return normalizedInn(value);
}
async function discoverDirectory(context, deps, provider) {
  if (!context.activity || !context.territory) {
    provider.status = 'needs_profile'; provider.note = 'Подтвердите продукт или услугу и территорию работы.'; return [];
  }
  // The key must permit the fields/methods and our publication use under its contract.
  const selfUrl = new URL('https://catalog.api.2gis.com/3.0/items/byitin');
  selfUrl.search = new URLSearchParams({ key: deps.env.DGIS_API_KEY, itin: context.inn, fields: 'items.itin,items.org' }).toString();
  provider.requests++;
  const selfData = await requestJson(deps.fetchImpl, selfUrl.href);
  if (selfData.meta && Number(selfData.meta.code) !== 200 || !selfData.result || !Array.isArray(selfData.result.items)) throw new Error('Directory identity lookup failed');
  const selfIds = new Set(selfData.result.items.flatMap(x => [String(x.id || ''), String(x.org && x.org.id || '')]).filter(Boolean));
  const url = new URL('https://catalog.api.2gis.com/3.0/items');
  const params = {
    key: deps.env.DGIS_API_KEY, q: context.activity + ' ' + context.territory,
    type: 'branch', locale: 'ru_RU', page_size: String(MAX_PROVIDER_ITEMS), search_type: 'one_branch',
    fields: 'items.itin,items.org,items.rubrics,items.full_address_name,items.point,items.dates'
  };
  if (context.location) {
    params.location = context.location.longitude + ',' + context.location.latitude;
    params.radius = String(Math.round(context.location.radiusKm * 1000));
  }
  url.search = new URLSearchParams(params).toString();
  provider.requests++;
  const data = await requestJson(deps.fetchImpl, url.href);
  if (data.meta && Number(data.meta.code) !== 200 || !data.result || !Array.isArray(data.result.items)) throw new Error('Invalid directory result');
  const result = [], seen = new Set();
  for (const item of data.result.items.slice(0, MAX_PROVIDER_ITEMS)) {
    if (!item || item.type && item.type !== 'branch') continue;
    const inn = innFromItin(item.itin), id = String(item.id || ''), orgId = String(item.org && item.org.id || '');
    if (!id || !item.name || inn === context.inn || selfIds.has(id) || orgId && selfIds.has(orgId)) continue;
    const identity = inn || orgId || id;
    if (seen.has(identity)) continue;
    seen.add(identity);
    const source = { key: 'dgis', name: '2ГИС', url: 'https://2gis.ru/firm/' + encodeURIComponent(id) };
    result.push({
      inn: inn || null, directoryId: id, name: text(item.name, 250), sourceType: 'directory', source,
      address: text(item.full_address_name || item.address_name, 300),
      category: Array.isArray(item.rubrics) ? item.rubrics.map(x => text(x.name)).filter(Boolean).join(', ').slice(0, 300) : '',
      point: item.point && Number.isFinite(item.point.lat) && Number.isFinite(item.point.lon) ? { latitude: item.point.lat, longitude: item.point.lon } : null,
      reasons: ['Подобран каталогом по указанной услуге и территории.', 'Пересечение аудитории, ценовой сегмент и конкурентный статус требуют подтверждения.'],
      evidence: { discovery: { status: 'observed', source, retrievedAt: deps.retrievedAt, queryBasis: { activity: context.activity, territory: context.territory } } }
    });
  }
  provider.status = result.length ? 'available' : 'no_results';
  provider.observedCount = result.length;
  provider.note = 'Показаны кандидаты из ограниченной выдачи каталога. Порядок не является оценкой силы конкурента.';
  return result;
}

async function demandAnalysis(context, deps, provider) {
  const demand = {
    status: provider.status, metric: 'search_interest', title: 'Поисковый интерес', series: [],
    query: context.activity || null, regionId: context.wordstatRegionId, availableThrough: null,
    documentedAvailableThrough: WORDSTAT_DOCUMENTED_CUTOFF, source: SOURCES.wordstat,
    note: 'Данных поискового интереса в этом отчёте нет. Отсутствие статистики не означает отсутствия спроса.',
    limitations: ['Частотность запросов не равна числу покупателей, продажам конкурента или денежной ёмкости рынка.']
  };
  if (!deps.capabilities.wordstat.enabled) return demand;
  if (!context.activity || !context.wordstatRegionId) {
    provider.status = demand.status = 'needs_profile';
    provider.note = demand.note = 'Для исторической статистики нужна продуктовая фраза и подтверждённый регион Wordstat.';
    return demand;
  }
  const catalog = await fetchMarketRegions({ env: deps.env, fetchImpl: deps.fetchImpl, now: deps.retrievedAt });
  provider.requests += catalog.requests;
  if (catalog.status !== 'available') {
    provider.status = demand.status = catalog.status;
    provider.note = demand.note = catalog.note;
    return demand;
  }
  const region = catalog.regions.find(x => x.id === context.wordstatRegionId && x.selectable);
  if (!region) {
    provider.status = demand.status = 'needs_profile';
    provider.note = demand.note = 'Выбранный код не подтверждён каталогом регионов. Выберите регион из актуального списка.';
    return demand;
  }
  demand.regionName = region.label;
  demand.regionPath = region.path;
  demand.regionVerifiedAt = catalog.retrievedAt;
  // Last fully available month is used. A partial October is never compared to a full month.
  const cutoff = new Date(WORDSTAT_DOCUMENTED_CUTOFF + 'T00:00:00Z');
  const current = new Date(deps.retrievedAt);
  const maxDate = new Date(Math.min(current.getTime(), cutoff.getTime()));
  const end = new Date(Date.UTC(maxDate.getUTCFullYear(), maxDate.getUTCMonth(), 0, 23, 59, 59));
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
  provider.requests++;
  const data = await requestJson(deps.fetchImpl, 'https://searchapi.api.cloud.yandex.net/v2/wordstat/dynamics', {
    method: 'POST', headers: { Authorization: 'Api-Key ' + deps.env.YANDEX_SEARCH_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ phrase: context.activity, period: 'PERIOD_MONTHLY', fromDate: start.toISOString(), toDate: end.toISOString(), regions: [context.wordstatRegionId], devices: ['DEVICE_ALL'], folderId: deps.env.YANDEX_CLOUD_FOLDER_ID })
  });
  if (!Array.isArray(data.results)) throw new Error('Invalid search statistics');
  const seen = new Set();
  demand.series = data.results.filter(x => {
    const date = String(x.date || '');
    const time = Date.parse(date), value = typeof x.count === 'number' || typeof x.count === 'string' && /^\d+$/.test(x.count) ? Number(x.count) : NaN;
    const month = date.slice(0, 7);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(date) || !Number.isFinite(time) || time < start.getTime() || time > end.getTime() || !Number.isSafeInteger(value) || value < 0 || seen.has(month)) return false;
    seen.add(month); return true;
  }).map(x => ({ date: x.date, count: Number(x.count) })).sort((a, b) => a.date.localeCompare(b.date));
  demand.status = provider.status = demand.series.length ? 'historical' : 'no_results';
  provider.observedCount = demand.series.length;
  demand.availableThrough = demand.series.length ? demand.series[demand.series.length - 1].date.slice(0, 7) : null;
  demand.note = demand.series.length ? 'Историческая частотность за полные месяцы. Свежая статистика после 7 октября 2026 года недоступна по текущему уведомлению источника.' : 'Источник не вернул статистику для выбранной фразы и периода; нулевой спрос не установлен.';
  provider.note = demand.note;
  return demand;
}

async function concurrentMap(items, limit, fn) {
  const results = new Array(items.length); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      try { results[i] = await fn(items[i], i); } catch (_) { results[i] = null; }
    }
  }));
  return results;
}
async function boundedCompany(enrichCompany, inn, timeoutMs) {
  let timeout;
  try {
    const job = Promise.resolve().then(() => enrichCompany({ inn, timeoutMs: Math.max(100, Math.min(15000, timeoutMs - 500)) }));
    return await Promise.race([job, new Promise(resolve => { timeout = setTimeout(() => resolve(null), timeoutMs); })]);
  } catch (_) { return null; } finally { clearTimeout(timeout); }
}
function cardFrom(candidate, research, subject, context) {
  const identity = candidate.inn && hasConfirmedIdentity(research, candidate.inn);
  const finance = identity ? compareFinancials(subject, research, context) : { status: 'not_comparable', year: null, subjectRevenue: null, candidateRevenue: null, revenueRatio: null, reason: 'Проверенные финансовые данные этого кандидата не получены.', limitations: [] };
  return {
    inn: candidate.inn || null, directoryId: candidate.directoryId || null,
    name: identity ? text(research.company || research.legalName, 250) || candidate.name : candidate.name || ('ИНН ' + candidate.inn),
    brand: candidate.sourceType === 'directory' ? candidate.name : null,
    sourceType: candidate.sourceType, source: candidate.source,
    matchStatus: candidate.sourceType === 'user_selected' ? 'user_selected' : 'requires_confirmation',
    confidence: identity ? 'medium' : 'low', identityVerified: !!identity,
    reasons: [...candidate.reasons],
    profile: {
      address: candidate.address || identity && research.profile && research.profile.address || '',
      addressType: candidate.sourceType === 'directory' ? 'business_location' : 'registered_address',
      activity: identity && research.profile && research.profile.okved || candidate.category || '',
      status: identity && research.profile && research.profile.status || 'Не подтверждён',
      point: candidate.point || null
    },
    evidence: { ...(candidate.evidence || {}), ...(identity ? research.evidence || {} : {}) },
    financialComparison: finance,
    caveat: candidate.sourceType === 'user_selected' ? 'Компания указана пользователем для сравнения. Прямое конкурентное пересечение не установлено автоматически.' : 'Кандидат в конкурентное окружение. Продукт, аудиторию и ценовой сегмент следует подтвердить.'
  };
}

async function enrichMarket(input, options = {}) {
  const context = normalizeMarketInput(input);
  const now = typeof options.now === 'function' ? options.now() : options.now || new Date();
  const retrievedAt = new Date(now).toISOString();
  const env = options.env || process.env;
  const capabilities = getMarketCapabilities(env);
  const deps = { env, capabilities, fetchImpl: options.fetchImpl || globalThis.fetch, retrievedAt };
  const research = options.research || null;
  const companyFn = options.enrichCompany;
  if (typeof companyFn !== 'function') throw new Error('Company research dependency required');
  const providers = {
    apifns: makeProvider(SOURCES.apifns, capabilities.apifns, 'Автоматический отбор финансовых аналогов требует подключённого источника данных.'),
    dgis: makeProvider(SOURCES.dgis, capabilities.dgis, 'Автоматический подбор по продукту и географии требует подключённого каталога.'),
    wordstat: makeProvider(SOURCES.wordstat, capabilities.wordstat, 'Поисковая статистика не подключена.')
  };
  const calls = await Promise.all([
    capabilities.apifns.enabled ? discoverRegistry(context, research, deps, providers.apifns).catch(e => { providerFailure(providers.apifns, e); return []; }) : [],
    capabilities.dgis.enabled ? discoverDirectory(context, deps, providers.dgis).catch(e => { providerFailure(providers.dgis, e); return []; }) : [],
    demandAnalysis(context, deps, providers.wordstat).catch(e => { providerFailure(providers.wordstat, e); return { status: providers.wordstat.status, metric: 'search_interest', title: 'Поисковый интерес', query: context.activity || null, regionId: context.wordstatRegionId, series: [], availableThrough: null, documentedAvailableThrough: WORDSTAT_DOCUMENTED_CUTOFF, source: SOURCES.wordstat, note: providers.wordstat.note, limitations: ['Частотность запросов не равна продажам.'] }; })
  ]);
  const registry = calls[0], directory = calls[1], demand = calls[2];
  const manual = context.candidateInns.map(inn => ({ inn, name: '', sourceType: 'user_selected', source: SOURCES.user, reasons: ['Компания указана пользователем для сравнения.'], evidence: { discovery: { status: 'user_claim', source: SOURCES.user, retrievedAt } } }));
  const chosen = [], seen = new Set([context.inn]);
  for (const candidate of [...manual, ...registry, ...directory]) {
    if (!candidate.inn || seen.has(candidate.inn)) continue;
    seen.add(candidate.inn); chosen.push(candidate);
    if (chosen.length >= MAX_CANDIDATES) break;
  }
  const timeoutMs = Math.max(100, Math.min(30000, Number(options.companyTimeoutMs) || 20000));
  const researched = await concurrentMap(chosen, 3, async candidate => ({ candidate, research: await boundedCompany(companyFn, candidate.inn, timeoutMs) }));
  const researchMap = new Map(researched.filter(Boolean).map(x => [x.candidate.inn, x.research]));
  const reviews = chosen.map(c => cardFrom(c, researchMap.get(c.inn), research, context));
  const direct = [], directIds = new Set([context.inn]);
  for (const candidate of [...manual, ...directory]) {
    const id = candidate.inn || candidate.directoryId;
    if (!id || directIds.has(id)) continue;
    directIds.add(id);
    const card = cardFrom(candidate, researchMap.get(candidate.inn), research, context);
    if (/недействующ|ликвид|прекращ/i.test(card.profile.status)) continue;
    direct.push(card);
    if (direct.length >= MAX_CANDIDATES) break;
  }
  const peers = reviews.filter(c => c.financialComparison.status === 'comparable')
    .sort((a, b) => Math.abs(Math.log(a.financialComparison.revenueRatio)) - Math.abs(Math.log(b.financialComparison.revenueRatio)))
    .slice(0, MAX_CANDIDATES).map(c => ({ ...c, matchStatus: 'scale_and_activity_match', reasons: ['Выручка в диапазоне от 0,5 до 2 размеров исследуемой компании за общий год.', 'Совпадает группа заявленной деятельности; реальная бизнес-модель требует проверки.'] }));
  const limitations = [
    'Подборка ограничена проверенными и доступными источникам компаниями; она не является полным рейтингом рынка.',
    'Одинаковый ОКВЭД и близкая выручка сами по себе не доказывают прямую конкуренцию.',
    'Юридический адрес не доказывает фактическую территорию продаж.',
    'Из публичных данных нельзя получить точные текущие продажи, рекламные бюджеты и клиентскую базу конкурента.'
  ];
  if (!hasConfirmedIdentity(research, context.inn)) limitations.unshift('ИНН основной компании пока не подтверждён источниками. Сопоставление финансовых показателей недоступно.');
  if (context.businessScope !== 'company') limitations.unshift('Выбрана точка или группа: финансовые показатели юридического лица не распределяются между объектами автоматически.');
  if (!capabilities.dgis.enabled || !capabilities.apifns.enabled) limitations.push('Часть автоматических источников не подключена. Можно добавить ИНН компаний для проверяемого сравнения.');
  const signals = [];
  if (peers.length) signals.push({ kind: 'calculation', title: 'Найдены сопоставимые по масштабу компании', text: 'В ограниченной выборке есть ' + peers.length + ' компаний с подтверждённой выручкой за общий год и близкой заявленной деятельностью. Это кандидаты для дальнейшего сравнения, а не оценка эффективности.', confidence: 'medium' });
  if (direct.length) signals.push({ kind: 'hypothesis', title: 'Есть кандидаты для проверки конкурентного окружения', text: 'Подтвердите пересечение продукта, аудитории, территории и ценового сегмента. Порядок карточек не означает силу конкурентной угрозы.', confidence: 'low' });
  const nextActions = [
    'Подтвердить фактический продукт, территорию продаж и границы исследуемого бизнеса.',
    'Сопоставить предложения выбранных компаний: состав продукта, цены, условия и аудиторию.',
    'Обсудить с BX, какие наблюдения проверить на данных о продажах и прибыли вашей компании.'
  ];
  const available = direct.length > 0 || peers.length > 0 || demand.series.length > 0;
  const ready = available && hasConfirmedIdentity(research, context.inn) && providers.dgis.status === 'available' && providers.apifns.status === 'available' && demand.series.length > 0;
  return {
    version: VERSION, inn: context.inn, researchedAt: retrievedAt, status: ready ? 'ready' : available || reviews.length ? 'partial' : 'unavailable',
    context, directCompetitors: direct, financialPeers: peers, candidateReviews: reviews, demand,
    changes: { status: 'no_baseline', items: [], note: 'Для подтверждённых рыночных изменений нужны сопоставимые наблюдения за разное время. Первый отчёт не доказывает рост или усиление конкурента.' },
    signals, nextActions, providers: Object.values(providers),
    coverage: { manualCandidates: manual.length, directoryCandidates: providers.dgis.observedCount, registryCandidates: providers.apifns.observedCount, attemptedCompanyLookups: researchMap.size, researchedCompanies: [...researchMap.values()].filter(Boolean).length, verifiedCompanies: reviews.filter(c => c.identityVerified).length, financialPeers: peers.length, directCandidates: direct.length, maxCompanyLookups: MAX_CANDIDATES, marketExhaustive: false },
    limitations, sources: Object.values(providers).map(({ key, name, url, status, note }) => ({ key, name, url, status, note }))
  };
}

module.exports = { enrichMarket, normalizeMarketInput, getMarketCapabilities, fetchMarketRegions, MarketInputError,
  _test: { normalizedInn, snapshots, compareFinancials, comparableIndustry, requestJson, discoverRegistry, discoverDirectory, demandAnalysis, hasConfirmedIdentity,
    flattenRegions, resetRegionCache: () => regionCatalogCache.clear() } };
