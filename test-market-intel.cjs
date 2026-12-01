'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { enrichMarket, normalizeMarketInput, getMarketCapabilities, fetchMarketRegions, _test } = require('./market-intel');

// Synthetic test profiles. No fixture is served to visitors or used as live data.
function makeInn(seed) {
  const first = String(seed).padStart(9, '0');
  const check = [2, 4, 10, 3, 5, 9, 4, 6, 8].reduce((s, w, i) => s + w * Number(first[i]), 0) % 11 % 10;
  return first + check;
}
const INNS = Array.from({ length: 10 }, (_, i) => makeInn(770000001 + i));
const at = '2026-12-01T10:00:00Z';
const source = { key: 'test-registry', name: 'Test source', url: 'https://example.org/records' };
function ev(inn, field, value, year = 2025, overrides = {}) {
  return { value, status: 'verified', entityInn: inn, reportingYear: year, unit: field === 'inn' ? 'identifier' : field === 'okved' ? null : 'RUB', source, retrievedAt: at, confidence: 'high', ...overrides };
}
function profile(inn, revenue, { year = 2025, profit = 1000000, code = '46.73', identity = true, status = 'Действующая' } = {}) {
  const evidence = { inn: ev(inn, 'inn', inn, null), revenue: ev(inn, 'revenue', revenue, year), netProfit: ev(inn, 'netProfit', profit, year), okved: ev(inn, 'okved', code, null) };
  return {
    inn, company: 'Тестовая компания ' + inn, dataQuality: { identityVerified: identity },
    profile: { okved: code + ' Тестовая деятельность', okvedCode: code, status, address: 'Тестовый юридический адрес' },
    evidence, facts: { revenue, netProfit: profit, latestYear: year },
    financialHistory: [{ inn, year, source, metrics: { revenue, netProfit: profit }, evidence }]
  };
}
const subject = profile(INNS[0], 10000000);
function options(profiles = {}, extra = {}) {
  return { research: subject, enrichCompany: async ({ inn }) => profiles[inn] || null, env: {}, now: at, ...extra };
}
function jsonResponse(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }); }

test('input accepts all-industry profile, normalizes duplicates and rejects fake INNs', () => {
  const x = normalizeMarketInput({ inn: INNS[0], activity: 'Промышленное оборудование', territory: 'Россия', businessScope: 'entity', candidateInns: [INNS[1], INNS[1], INNS[0]] });
  assert.equal(x.businessScope, 'company');
  assert.deepEqual(x.candidateInns, [INNS[1]]);
  for (const inn of ['0000000000', '000000000000', 'abc' + INNS[0], INNS[0].slice(0, -1) + ((Number(INNS[0].at(-1)) + 1) % 10)]) {
    assert.throws(() => normalizeMarketInput({ inn }), /ИНН/);
  }
  assert.throws(() => normalizeMarketInput({ inn: INNS[0], candidateInns: INNS.slice(1, 7) }), /пяти/);
  assert.throws(() => normalizeMarketInput({ inn: INNS[0], candidateInns: ['bad'] }), /некорректен/);
});

test('user-provided website never permits executable protocols or private hosts', () => {
  for (const website of ['javascript:alert(1)', 'http://127.0.0.1/x', 'http://169.254.169.254/', 'https://user:password@example.org/', 'file:///etc/passwd', 'http://thing.local/', 'http://[::1]/']) {
    assert.throws(() => normalizeMarketInput({ inn: INNS[0], website }), /адрес/);
  }
  assert.equal(normalizeMarketInput({ inn: INNS[0], website: 'example.org' }).website, 'https://example.org/');
});

test('nothing configured means unavailable, not zero competitors or invented five', async () => {
  let fetchCalls = 0, researchCalls = 0;
  const result = await enrichMarket({ inn: INNS[0], activity: 'Оптовая торговля', territory: 'Москва' }, options({}, {
    fetchImpl: async () => { fetchCalls++; throw new Error('must not fetch'); },
    enrichCompany: async () => { researchCalls++; }
  }));
  assert.equal(result.status, 'unavailable');
  assert.deepEqual(result.directCompetitors, []);
  assert.deepEqual(result.financialPeers, []);
  assert.equal(result.coverage.registryCandidates, null);
  assert.equal(result.coverage.directoryCandidates, null);
  assert.equal(result.coverage.marketExhaustive, false);
  assert.equal(result.demand.status, 'not_configured');
  assert.deepEqual(result.demand.series, []);
  assert.equal(fetchCalls, 0); assert.equal(researchCalls, 0);
});

test('credentials alone do not enable paid requests or publication rights', () => {
  const env = { APIFNS_API_KEY: 'test-secret', DGIS_API_KEY: 'test-secret', YANDEX_SEARCH_API_KEY: 'test-secret', YANDEX_CLOUD_FOLDER_ID: 'test-folder' };
  assert.equal(getMarketCapabilities(env).apifns.enabled, false);
  env.BX_APIFNS_ENABLED = 'true';
  assert.equal(getMarketCapabilities(env).apifns.status, 'rights_not_confirmed');
  env.BX_APIFNS_REUSE_APPROVED = 'true';
  assert.equal(getMarketCapabilities(env).apifns.enabled, true);
  assert(!JSON.stringify(getMarketCapabilities(env)).includes('test-secret'));
});

test('manual candidates produce a real financial comparison, with explicit provenance and no threat ranking', async () => {
  const result = await enrichMarket({ inn: INNS[0], businessScope: 'company', candidateInns: [INNS[1]] }, options({ [INNS[1]]: profile(INNS[1], 12000000, { profit: -1200000 }) }));
  assert.equal(result.status, 'partial');
  assert.equal(result.directCompetitors[0].matchStatus, 'user_selected');
  assert.match(result.directCompetitors[0].caveat, /не установлено автоматически/);
  assert.equal(result.financialPeers.length, 1);
  const comparison = result.financialPeers[0].financialComparison;
  assert.equal(comparison.year, 2025);
  assert.equal(comparison.revenueRatio, 1.2);
  assert.equal(comparison.candidateNetMargin, -0.1);
  assert.equal(comparison.evidence.candidateRevenue.entityInn, INNS[1]);
});

test('never compare a foreign INN, an unverified identity or a conflict field', async () => {
  const foreign = profile(INNS[2], 12000000);
  let result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({ [INNS[1]]: foreign }));
  assert.equal(result.financialPeers.length, 0);
  assert.equal(result.candidateReviews[0].identityVerified, false);
  const conflict = profile(INNS[1], 12000000);
  conflict.evidence.revenue.status = 'conflict';
  result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({ [INNS[1]]: conflict }));
  assert.equal(result.financialPeers.length, 0);
  const unverified = profile(INNS[1], 12000000, { identity: false });
  result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({ [INNS[1]]: unverified }));
  assert.equal(result.financialPeers.length, 0);
});

test('annual comparison selects a common year instead of mixing latest years', () => {
  const candidate = profile(INNS[1], 40000000, { year: 2025 });
  const priorCandidate = profile(INNS[1], 12000000, { year: 2024 });
  candidate.financialHistory.push(priorCandidate.financialHistory[0]);
  const oldSubject = profile(INNS[0], 10000000, { year: 2024 });
  const result = _test.compareFinancials(oldSubject, candidate, normalizeMarketInput({ inn: INNS[0] }));
  assert.equal(result.status, 'comparable');
  assert.equal(result.year, 2024); assert.equal(result.revenueRatio, 1.2);
  const unmatched = _test.compareFinancials(subject, priorCandidate, normalizeMarketInput({ inn: INNS[0] }));
  assert.equal(unmatched.status, 'not_comparable');
  assert.equal(unmatched.candidateRevenue, null);
});

test('reporting-year mismatch or unknown currency suppresses comparison', () => {
  const candidate = profile(INNS[1], 12000000);
  candidate.evidence.revenue.reportingYear = 2024;
  candidate.evidence.revenue.unit = 'THOUSAND_RUB';
  const result = _test.compareFinancials(subject, candidate, normalizeMarketInput({ inn: INNS[0] }));
  assert.equal(result.status, 'not_comparable');
  assert.equal(result.revenueRatio, null);
});

test('profit margin does not mix periods or sources', () => {
  const candidate = profile(INNS[1], 12000000);
  candidate.evidence.netProfit.reportingYear = 2024;
  let result = _test.compareFinancials(subject, candidate, normalizeMarketInput({ inn: INNS[0] }));
  assert.equal(result.status, 'comparable'); assert.equal(result.candidateNetMargin, null);
  candidate.evidence.netProfit.reportingYear = 2025;
  candidate.evidence.netProfit.source = { ...source, key: 'other' };
  result = _test.compareFinancials(subject, candidate, normalizeMarketInput({ inn: INNS[0] }));
  assert.equal(result.candidateNetMargin, null);
});

test('point and group scope cannot use legal-entity revenue as comparable scale', async () => {
  for (const businessScope of ['point', 'network']) {
    const result = await enrichMarket({ inn: INNS[0], businessScope, candidateInns: [INNS[1]] }, options({ [INNS[1]]: profile(INNS[1], 12000000) }));
    assert.equal(result.financialPeers.length, 0);
    assert.match(result.candidateReviews[0].financialComparison.reason, /точки или группы/);
  }
});

test('same turnover in different industries is not a financial peer', async () => {
  const result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({ [INNS[1]]: profile(INNS[1], 10000000, { code: '62.01' }) }));
  assert.equal(result.financialPeers.length, 0);
  assert.match(result.candidateReviews[0].financialComparison.reason, /виды деятельности различаются/);
});

test('zero subject revenue and unavailable data never become a valid peer', () => {
  const zero = profile(INNS[0], 0);
  const context = normalizeMarketInput({ inn: INNS[0] });
  assert.equal(_test.compareFinancials(zero, profile(INNS[1], 0), context).status, 'not_comparable');
  const missing = profile(INNS[1], null);
  assert.equal(_test.compareFinancials(subject, missing, context).status, 'not_comparable');
});

test('inactive companies do not appear as direct active competitors or peers', async () => {
  const result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({ [INNS[1]]: profile(INNS[1], 10000000, { status: 'Недействующая' }) }));
  assert.equal(result.directCompetitors.length, 0);
  assert.equal(result.financialPeers.length, 0);
  assert.equal(result.candidateReviews.length, 1);
});

test('timeouts keep the candidate visible with missing evidence, not fake values', async () => {
  const result = await enrichMarket({ inn: INNS[0], candidateInns: [INNS[1]] }, options({}, { enrichCompany: async () => new Promise(() => {}), companyTimeoutMs: 100 }));
  assert.equal(result.candidateReviews[0].identityVerified, false);
  assert.equal(result.candidateReviews[0].financialComparison.candidateRevenue, null);
  assert.equal(result.financialPeers.length, 0);
});

test('registry adapter uses explicit filters, normalizes candidates and does not publish credentials', async () => {
  let request;
  const env = { APIFNS_API_KEY: 'test-secret', BX_APIFNS_ENABLED: 'true', BX_APIFNS_REUSE_APPROVED: 'true' };
  const result = await enrichMarket({ inn: INNS[0], regionCode: '77' }, options({ [INNS[1]]: profile(INNS[1], 12000000) }, {
    env, fetchImpl: async (url, opts) => {
      request = { url, opts };
      return jsonResponse({ items: [{ 'ЮЛ': { 'ИНН': INNS[0], 'НаимСокрЮЛ': 'Self' } }, { 'ЮЛ': { 'ИНН': INNS[1], 'НаимСокрЮЛ': 'Candidate' } }, { 'ЮЛ': { 'ИНН': INNS[1] } }, { 'ЮЛ': { 'ИНН': '0000000000' } }] });
    }
  }));
  assert.equal(request.url, 'https://api-fns.ru/api/search');
  assert.equal(request.opts.method, 'POST');
  const filters = new URLSearchParams(request.opts.body).get('filter');
  assert.match(filters, /okved46\.73/); assert.match(filters, /region77/); assert.match(filters, /vyruchka>5000<20000/);
  assert.equal(result.financialPeers.length, 1);
  assert.equal(result.directCompetitors.length, 0);
  assert.equal(result.providers.find(p => p.key === 'apifns').observedCount, 1);
  assert(!JSON.stringify(result).includes('test-secret'));
});

test('upstream failure and successful empty result remain different states', async () => {
  const env = { APIFNS_API_KEY: 'secret-should-not-leak', BX_APIFNS_ENABLED: 'true', BX_APIFNS_REUSE_APPROVED: 'true' };
  let result = await enrichMarket({ inn: INNS[0] }, options({}, { env, fetchImpl: async () => { throw new Error('secret-should-not-leak'); } }));
  let provider = result.providers.find(p => p.key === 'apifns');
  assert.equal(provider.status, 'unavailable'); assert.equal(provider.observedCount, null);
  assert(!JSON.stringify(result).includes('secret-should-not-leak'));
  result = await enrichMarket({ inn: INNS[0] }, options({}, { env, fetchImpl: async () => jsonResponse({ items: [] }) }));
  provider = result.providers.find(p => p.key === 'apifns');
  assert.equal(provider.status, 'no_results'); assert.equal(provider.observedCount, 0);
  assert.equal(result.coverage.marketExhaustive, false);
});

test('directory excludes own organisation and duplicate branches, keeps unidentified businesses without invented INN', async () => {
  const env = { DGIS_API_KEY: 'test-secret', BX_2GIS_ENABLED: 'true', BX_2GIS_REUSE_APPROVED: 'true' };
  const fetched = [];
  const result = await enrichMarket({ inn: INNS[0], activity: 'Оборудование', territory: 'Москва' }, options({ [INNS[1]]: profile(INNS[1], 11000000) }, {
    env, fetchImpl: async url => {
      fetched.push(url);
      if (url.includes('/byitin')) return jsonResponse({ meta: { code: 200 }, result: { items: [{ id: 'self-branch', org: { id: 'self-org' }, itin: INNS[0] }] } });
      return jsonResponse({ meta: { code: 200 }, result: { items: [
        { id: 'self-branch', name: 'Own branch', itin: INNS[0], type: 'branch' },
        { id: 'self-other', name: 'Own other branch', org: { id: 'self-org' }, type: 'branch' },
        { id: 'other-a', name: 'Other', org: { id: 'other-org' }, itin: INNS[1], type: 'branch' },
        { id: 'other-b', name: 'Other branch', org: { id: 'other-org' }, itin: INNS[1], type: 'branch' },
        { id: 'unknown', name: 'No legal identifier', type: 'branch' }
      ] } });
    }
  }));
  assert.equal(fetched.length, 2);
  assert.equal(result.directCompetitors.length, 2);
  assert.equal(result.directCompetitors[0].inn, INNS[1]);
  assert.equal(result.directCompetitors[1].inn, null);
  assert.equal(result.directCompetitors[1].financialComparison.candidateRevenue, null);
  assert.equal(result.directCompetitors[0].matchStatus, 'requires_confirmation');
});

test('historical Wordstat excludes partial/recent/invalid values and never claims live demand', async () => {
  _test.resetRegionCache();
  let payload;
  const env = { YANDEX_SEARCH_API_KEY: 'test-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
  const result = await enrichMarket({ inn: INNS[0], activity: 'Купить оборудование', territory: 'Москва', wordstatRegionId: 213 }, options({}, {
    env, fetchImpl: async (_url, opts) => {
      if (_url.endsWith('/getRegionsTree')) return jsonResponse({ regions: [{ id: '213', label: 'Москва' }] });
      payload = JSON.parse(opts.body);
      return jsonResponse({ results: [
        { date: '2026-08-01T00:00:00Z', count: '1200' }, { date: '2026-09-01T00:00:00Z', count: '1000' },
        { date: '2026-09-01T00:00:00Z', count: '9999' }, { date: '2026-10-01T00:00:00Z', count: '500' },
        { date: '2026-09-08T00:00:00Z', count: -1 }, { date: 'invalid', count: '2' }
      ] });
    }
  }));
  assert.equal(payload.period, 'PERIOD_MONTHLY');
  assert.equal(payload.toDate, '2026-09-30T23:59:59.000Z');
  assert.equal(result.demand.status, 'historical');
  assert.equal(result.demand.availableThrough, '2026-09');
  assert.equal(result.demand.series.length, 2);
  assert.equal(result.demand.series[1].count, 1000);
  assert.equal(result.demand.regionName, 'Москва');
  assert.match(result.demand.note, /Историческая/);
  assert(!JSON.stringify(result).includes('test-secret'));
});

test('unknown Wordstat region causes no paid call and no unlabelled global statistic', async () => {
  const env = { YANDEX_SEARCH_API_KEY: 'key', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
  let calls = 0;
  const result = await enrichMarket({ inn: INNS[0], activity: 'Купить оборудование', territory: 'Москва' }, options({}, { env, fetchImpl: async () => { calls++; } }));
  assert.equal(calls, 0); assert.equal(result.demand.status, 'needs_profile');
});

test('candidate budget and concurrency are bounded and duplicated INNs are fetched once', async () => {
  let active = 0, max = 0, calls = 0;
  const result = await enrichMarket({ inn: INNS[0], candidateInns: [...INNS.slice(1, 6), INNS[1]] }, options({}, {
    enrichCompany: async ({ inn }) => { active++; calls++; max = Math.max(max, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return profile(inn, 12000000); }
  }));
  assert.equal(calls, 5); assert(max <= 3); assert.equal(result.financialPeers.length, 5); assert.equal(result.directCompetitors.length, 5);
  assert.equal(new Set(result.financialPeers.map(c => c.inn)).size, 5);
});

test('oversized and invalid upstream responses are rejected', async () => {
  await assert.rejects(() => _test.requestJson(async () => new Response('x'.repeat(1024 * 1024 + 1)), 'https://example.org/'));
  await assert.rejects(() => _test.requestJson(async () => new Response('not json'), 'https://example.org/'));
  await assert.rejects(() => _test.requestJson(async () => jsonResponse({}, 403), 'https://example.org/'));
});

test('region catalog makes no request without configured credentials and rights', async () => {
  _test.resetRegionCache();
  let calls = 0;
  const result = await fetchMarketRegions({ env: {}, now: at, fetchImpl: async () => { calls++; } });
  assert.equal(result.status, 'not_configured');
  assert.deepEqual(result.regions, []); assert.equal(calls, 0);
  const restricted = await fetchMarketRegions({ env: { YANDEX_SEARCH_API_KEY: 'region-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true' }, now: at, fetchImpl: async () => { calls++; } });
  assert.equal(restricted.status, 'rights_not_confirmed'); assert.equal(calls, 0);
});

test('official region tree is flattened without invented identifiers and conflicting codes are not selectable', async () => {
  _test.resetRegionCache();
  const env = { YANDEX_SEARCH_API_KEY: 'region-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
  let request;
  const result = await fetchMarketRegions({ env, now: at, fetchImpl: async (url, opts) => {
    request = { url, opts };
    return jsonResponse({ regions: [{ id: '225', label: 'Россия', children: [
      { id: '213', label: 'Москва' },
      { id: '1', label: 'Москва и Московская область', children: [{ id: '1', name: 'Московская область' }] },
      { id: 'not-an-id', label: 'Unknown' }, { id: '99', label: '' }
    ] }] });
  } });
  assert.equal(request.url, 'https://searchapi.api.cloud.yandex.net/v2/wordstat/getRegionsTree');
  assert.deepEqual(JSON.parse(request.opts.body), { folderId: 'folder' });
  assert.equal(result.status, 'available');
  assert.deepEqual(result.regions.map(r => r.id), [225, 213, 1]);
  assert.equal(result.regions[1].path, 'Россия / Москва');
  assert.equal(result.regions[1].parentId, 225);
  assert.equal(result.regions[2].selectable, false);
  assert.deepEqual(result.regions[2].sourceLabels, ['Москва и Московская область', 'Московская область']);
  assert(!JSON.stringify(result).includes('region-secret'));
});

test('region catalog cache coalesces requests, expires, and never serves a stale catalog after a failed refresh', async () => {
  _test.resetRegionCache();
  const env = { YANDEX_SEARCH_API_KEY: 'cache-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
  let calls = 0;
  const fetchImpl = async () => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return jsonResponse({ regions: [{ id: '213', label: 'Москва' }] }); };
  const [first, concurrent] = await Promise.all([fetchMarketRegions({ env, now: at, fetchImpl }), fetchMarketRegions({ env, now: at, fetchImpl })]);
  assert.equal(calls, 1); assert.equal(first.requests, 1); assert.equal(concurrent.requests, 0);
  assert.equal(concurrent.fromCache, true);
  const cached = await fetchMarketRegions({ env, now: '2026-12-01T12:00:00Z', fetchImpl });
  assert.equal(calls, 1); assert.equal(cached.fromCache, true);
  const unavailable = await fetchMarketRegions({ env, now: '2026-12-02T12:00:00Z', fetchImpl: async () => { calls++; throw new Error('cache-secret'); } });
  assert.equal(calls, 2); assert.equal(unavailable.status, 'unavailable');
  assert.deepEqual(unavailable.regions, []);
  assert(!JSON.stringify(unavailable).includes('cache-secret'));
  const failureCached = await fetchMarketRegions({ env, now: '2026-12-02T12:00:30Z', fetchImpl });
  assert.equal(calls, 2); assert.equal(failureCached.status, 'unavailable');
  const recovered = await fetchMarketRegions({ env, now: '2026-12-02T12:01:01Z', fetchImpl });
  assert.equal(calls, 3); assert.equal(recovered.status, 'available');
});

test('unknown or conflicted region ID never triggers a paid dynamics request', async () => {
  _test.resetRegionCache();
  const env = { YANDEX_SEARCH_API_KEY: 'unknown-region-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
  const urls = [];
  const fetchImpl = async url => {
    urls.push(url);
    return jsonResponse({ regions: [{ id: '213', label: 'Москва' }, { id: '1', label: 'Область' }, { id: '1', label: 'Область и город' }] });
  };
  for (const wordstatRegionId of [999, 1]) {
    const result = await enrichMarket({ inn: INNS[0], activity: 'Оборудование', territory: 'Москва', wordstatRegionId }, options({}, { env, fetchImpl }));
    assert.equal(result.demand.status, 'needs_profile');
    assert.deepEqual(result.demand.series, []);
  }
  assert.equal(urls.length, 1);
  assert(urls.every(url => url.endsWith('/getRegionsTree')));
});

test('invalid or empty region catalogs fail closed', async () => {
  for (const body of [{ regions: [] }, { regions: [{ id: 'bad', label: 'Bad' }] }, { unexpected: [] }]) {
    _test.resetRegionCache();
    const env = { YANDEX_SEARCH_API_KEY: 'malformed-region-secret', YANDEX_CLOUD_FOLDER_ID: 'folder', BX_WORDSTAT_ENABLED: 'true', BX_WORDSTAT_REUSE_APPROVED: 'true' };
    const result = await fetchMarketRegions({ env, now: at, fetchImpl: async () => jsonResponse(body) });
    assert.equal(result.status, 'unavailable'); assert.deepEqual(result.regions, []);
  }
});
