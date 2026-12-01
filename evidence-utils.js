'use strict';

// A financial value is usable only with a verified entity, period and unit.
const FINANCIAL_FIELDS = Object.freeze([
  'revenue', 'netProfit', 'assets', 'currentAssets', 'currentLiabilities',
  'equity', 'receivables', 'payables', 'inventory', 'cash'
]);
const CODE_FIELDS = Object.freeze({
  '2110':'revenue', '2400':'netProfit', '1600':'assets', '1200':'currentAssets',
  '1500':'currentLiabilities', '1300':'equity', '1230':'receivables',
  '1520':'payables', '1210':'inventory', '1250':'cash'
});

function numberFrom(value) {
  if (typeof value === 'number') return Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? value : null;
  if (typeof value !== 'string') return null;
  let s = value.trim().replace(/[\s\u00a0\u202f\u2009]/g, '').replace(/[−﹣－]/g, '-');
  if (!s || !/^(?:[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)|\((?:\d+(?:[.,]\d+)?|[.,]\d+)\))$/.test(s)) return null;
  if (s.startsWith('(')) s = '-' + s.slice(1, -1);
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : null;
}

function normalizeInn(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim().replace(/\s/g, '') : '';
}

function validYear(value) {
  const n = numberFrom(value);
  return Number.isInteger(n) && n >= 1990 && n < new Date().getUTCFullYear() ? n : null;
}

function publicSource(source) {
  return source ? { key:source.key, name:source.name, url:source.url } : null;
}

function emptyEvidence(inn, reason = 'Нет подтверждённых данных', unit = 'RUB') {
  return { value:null, status:'missing', entityInn:inn, reportingYear:null, unit, source:null,
    retrievedAt:null, confidence:'low', reason, kind:'fact' };
}

function evidence(value, { inn, year = null, unit = null, source, confidence = 'medium', reason = '', kind = 'fact' }) {
  if (value === null || value === undefined || value === '') return emptyEvidence(inn, reason || 'Нет подтверждённых данных', unit);
  return { value, status:'verified', entityInn:inn, reportingYear:year, unit,
    source:publicSource(source), retrievedAt:source.retrievedAt || new Date().toISOString(), confidence,
    kind, ...(reason ? {reason} : {}) };
}

function normalizeSnapshot(snapshot, source, inn) {
  if (!snapshot || normalizeInn(snapshot.inn) !== inn || !source.identityVerified || snapshot.periodKind !== 'annual') return null;
  const year = validYear(snapshot.year);
  if (!year || snapshot.unit !== 'RUB') return null;
  const metrics = {}, fields = {};
  for (const key of FINANCIAL_FIELDS) {
    const value = numberFrom(snapshot.metrics && snapshot.metrics[key]);
    // Negative equity and profit are meaningful; negative revenue or assets are not comparable.
    const allowed = Number.isFinite(value) && (['equity', 'netProfit'].includes(key) || value >= 0);
    metrics[key] = allowed ? value : null;
    fields[key] = allowed ? evidence(value, {inn, year, unit:'RUB', source,
      confidence:source.official ? 'high' : 'medium'}) : emptyEvidence(inn,
      Number.isFinite(value) ? 'Отрицательное значение требует проверки первичного отчёта' : 'Показатель отсутствует в выбранном отчёте');
  }
  if (!FINANCIAL_FIELDS.some(key => Number.isFinite(metrics[key]))) return null;
  return { year, inn, source:publicSource(source), retrievedAt:source.retrievedAt,
    periodKind:'annual', unit:'RUB', metrics, evidence:fields, official:!!source.official,
    restated:!!snapshot.restated };
}

function selectFinancialEvidence(results, inn) {
  const candidates = [];
  const suppressedFields = [];
  for (const result of results) {
    const data = result.data || {};
    for (const field of data.suppressedFinancialFields || []) {
      suppressedFields.push({field, source:publicSource(result.source), reason:'Не подтверждены ИНН, год, единицы или структура отчётности'});
    }
    if (!result.source.identityVerified || normalizeInn(data.inn) !== inn) continue;
    for (const raw of data.financialHistory || []) {
      const snap = normalizeSnapshot(raw, result.source, inn);
      if (snap) candidates.push(snap);
    }
  }
  // Prefer an authoritative statement, then the most recent comparable annual period.
  // We intentionally do not fill holes in one statement from another provider.
  candidates.sort((a,b) => Number(b.official) - Number(a.official) || b.year - a.year || Number(b.restated) - Number(a.restated));
  const byYear = new Map();
  for (const snap of candidates) if (!byYear.has(snap.year)) byYear.set(snap.year, snap);
  const conflicts = [];
  for (const [year, selected] of byYear) {
    for (const candidate of candidates) {
      if (candidate.year !== year || candidate.source.key === selected.source.key) continue;
      for (const field of FINANCIAL_FIELDS) {
        const a = selected.metrics[field], b = candidate.metrics[field];
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        // Mirrored cards can round values; material mismatches require verification.
        if (Math.abs(a - b) <= Math.max(1000, Math.abs(a) * .01)) continue;
        conflicts.push({field, year, entityInn:inn, values:[{value:a,source:selected.source},{value:b,source:candidate.source}],
          reason:'Источники дают разные значения за один год; требуется сверка отчёта'});
        selected.evidence[field] = {...selected.evidence[field], status:'conflict', confidence:'low',
          reason:'Есть противоречие между источниками; показатель не используется в сравнении'};
        selected.metrics[field] = null;
      }
    }
  }
  const selected = candidates.find(snap => byYear.get(snap.year) === snap) || null;
  const allEvidence = {};
  for (const key of FINANCIAL_FIELDS) allEvidence[key] = selected ? selected.evidence[key] : emptyEvidence(inn);
  let previous = null;
  if (selected) previous = candidates.find(s => s.year === selected.year - 1 && s.source.key === selected.source.key) || null;
  const previousEvidence = previous && previous.evidence.revenue.status === 'verified'
    ? previous.evidence.revenue : emptyEvidence(inn, 'Нет сопоставимой выручки за предыдущий год в том же источнике');
  allEvidence.revenuePrev = previousEvidence;
  allEvidence.netProfitPrev = previous && previous.evidence.netProfit.status === 'verified'
    ? previous.evidence.netProfit : emptyEvidence(inn, 'Нет сопоставимой прибыли за предыдущий год в том же источнике');
  const ratios = {};
  function ratio(key, numerator, denominator, formula, differentYears = false) {
    const a=allEvidence[numerator], b=allEvidence[denominator];
    const consistent = a.status==='verified' && b.status==='verified' && a.entityInn===b.entityInn
      && a.unit===b.unit && a.source.key===b.source.key
      && (differentYears ? a.reportingYear===b.reportingYear+1 : a.reportingYear===b.reportingYear)
      && Number.isFinite(a.value) && Number.isFinite(b.value) && b.value>0;
    const value = consistent ? (key==='revenueGrowth' ? a.value/b.value-1 : a.value/b.value) : null;
    ratios[key] = Number.isFinite(value) ? value : null;
    allEvidence[key] = Number.isFinite(value) ? {...evidence(value,{inn,year:a.reportingYear,unit:'ratio',source:{...a.source,retrievedAt:a.retrievedAt},confidence:a.confidence==='high'&&b.confidence==='high'?'high':'medium',kind:'calculation'}), inputs:[numerator,denominator],formula}
      : {...emptyEvidence(inn,'Недостаточно сопоставимых подтверждённых показателей','ratio'), kind:'calculation',inputs:[numerator,denominator],formula};
  }
  ratio('revenueGrowth','revenue','revenuePrev','revenue / revenuePrev - 1',true);
  ratio('netMargin','netProfit','revenue','netProfit / revenue');
  ratio('currentRatio','currentAssets','currentLiabilities','currentAssets / currentLiabilities');
  ratio('equityShare','equity','assets','equity / assets');
  ratio('receivablesShare','receivables','revenue','receivables / revenue');
  return {selected, history:[...byYear.values()].sort((a,b)=>b.year-a.year), evidence:allEvidence, ratios, conflicts,suppressedFields};
}

module.exports = {FINANCIAL_FIELDS,CODE_FIELDS,numberFrom,normalizeInn,validYear,publicSource,evidence,emptyEvidence,selectFinancialEvidence};
