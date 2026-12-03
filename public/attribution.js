(function (root) {
  'use strict';
  var SOURCES = ['yandex', 'google', 'bing', 'vk', 'partner', 'email', 'direct', 'other', 'unknown'];
  var MEDIA = ['organic', 'referral', 'social', 'email', 'direct', 'campaign', 'unknown'];
  var PAGES = ['/', '/about', '/sergey-savinov', '/products', '/projects', '/board', '/methodology', '/tools', '/intelligence', '/contact', '/privacy', '/quick-scan', '/sample-report', '/company-check.html', '/xray'];
  function publicPath(value) {
    if (typeof value !== 'string' || value.length > 150 || /[?#%\s\\]/.test(value)) return '';
    var p = value.replace(/\/+$/, '') || '/';
    if (PAGES.indexOf(p) !== -1) return p;
    return /^\/(?:intelligence|solutions|projects)\/[a-z][a-z0-9-]{0,100}$/.test(p) ? p : '';
  }
  function cleanAttribution(input) {
    input = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    var source = SOURCES.indexOf(input.source) !== -1 ? input.source : 'unknown';
    var medium = MEDIA.indexOf(input.medium) !== -1 ? input.medium : 'unknown';
    var campaign = typeof input.campaign === 'string' && /^[a-z][a-z0-9_-]{0,59}$/i.test(input.campaign) && !/\d{7,}/.test(input.campaign) ? input.campaign.toLowerCase() : '';
    return { source: source, medium: medium, campaign: campaign, landingPath: publicPath(input.landingPath), basis: 'browser_reported' };
  }
  function detectSource(host) {
    host = String(host || '').toLowerCase();
    if (/(^|\.)yandex\.(ru|com|by|kz|uz)$/.test(host) || host === 'ya.ru') return ['yandex', 'organic'];
    if (/(^|\.)google\.(com|ru|by|kz|de|fi|co\.uk)$/.test(host)) return ['google', 'organic'];
    if (/(^|\.)bing\.com$/.test(host)) return ['bing', 'organic'];
    if (/(^|\.)(vk\.com|vk\.ru)$/.test(host)) return ['vk', 'social'];
    return host ? ['other', 'referral'] : ['direct', 'direct'];
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { cleanAttribution: cleanAttribution, publicPath: publicPath, detectSource: detectSource };
  if (!root || !root.document || !root.location) return;
  var KEY = 'bx_source_v1';
  var now = Date.now();
  var value;
  try { var saved = JSON.parse(root.sessionStorage.getItem(KEY) || 'null'); if (saved && now >= saved.at && now - saved.at < 30 * 60 * 1000) value = cleanAttribution(saved.value); } catch (_) {}
  var refHost = '';
  try { refHost = new URL(root.document.referrer).hostname; } catch (_) {}
  var external = refHost && refHost !== root.location.hostname && refHost !== 'business-xray-staging-2.onrender.com';
  var params = new URLSearchParams(root.location.search);
  var rawSource = (params.get('utm_source') || '').toLowerCase();
  var knownCampaign = SOURCES.indexOf(rawSource) !== -1 && rawSource !== 'unknown';
  if (!value || external || knownCampaign) {
    var pair = detectSource(external ? refHost : '');
    var rawMedium = params.get('utm_medium') || '';
    value = cleanAttribution({ source: knownCampaign ? rawSource : pair[0], medium: knownCampaign ? (MEDIA.indexOf(rawMedium) !== -1 ? rawMedium : 'campaign') : pair[1], campaign: knownCampaign ? params.get('utm_campaign') : '', landingPath: root.location.pathname });
  }
  try { root.sessionStorage.setItem(KEY, JSON.stringify({ at: now, value: value })); } catch (_) {}
  root.bxAttribution = function () { return cleanAttribution(value); };
})(typeof window !== 'undefined' ? window : null);
