(function (root) {
  'use strict';

  var STORAGE_KEY = 'bx.theme.v1';
  var THEMES = Object.freeze([
    Object.freeze({ id: 'copper', name: 'Медь', description: 'Тёплый, уверенный, архитектурный', background: '#f4f0e9', accent: '#b64e2e', ink: '#272621' }),
    Object.freeze({ id: 'graphite', name: 'Графит', description: 'Глубокий графит и мягкий металл', background: '#232220', accent: '#d9aa7c', ink: '#f0e8dc' }),
    Object.freeze({ id: 'cobalt', name: 'Кобальт', description: 'Свет, чистые линии, яркий акцент', background: '#f8f8f5', accent: '#2c43b5', ink: '#22252b' }),
    Object.freeze({ id: 'sage', name: 'Шалфей', description: 'Спокойный, природный, собранный', background: '#e6ece5', accent: '#294f42', ink: '#202f29' }),
    Object.freeze({ id: 'atelier', name: 'Ателье', description: 'Редакционная эстетика и характер', background: '#f0e5d6', accent: '#6e3540', ink: '#302925' }),
    Object.freeze({ id: 'midnight', name: 'Полночь', description: 'Тёплый свет и мягкий футуризм', background: '#201d32', accent: '#efa984', ink: '#f4ecdf' }),
    Object.freeze({ id: 'signal', name: 'Сигнал', description: 'Энергичный, точный, выразительный', background: '#eeeae2', accent: '#bb3537', ink: '#252423' })
  ]);

  function themeById(value) {
    return THEMES.find(function (theme) { return theme.id === value; }) || null;
  }

  function resolveTheme(search, saved) {
    var requested = '';
    try { requested = new URLSearchParams(search || '').get('theme'); } catch (_) {}
    return (themeById(requested) || themeById(saved) || THEMES[0]).id;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { THEMES: THEMES, STORAGE_KEY: STORAGE_KEY, resolveTheme: resolveTheme };
  }
  if (!root || !root.document) return;

  var document = root.document;
  var saved = null;
  try { saved = root.localStorage.getItem(STORAGE_KEY); } catch (_) {}
  var current = resolveTheme(root.location && root.location.search, saved);
  var trigger, dialog, backdrop, announcer;
  var opened = false, previousFocus = null, previousOverflow = '';
  var hiddenSiblings = [];

  function applyTheme(id, persist) {
    var theme = themeById(id);
    if (!theme) return false;
    current = theme.id;
    document.documentElement.setAttribute('data-theme', current);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme.background);
    if (persist) {
      try { root.localStorage.setItem(STORAGE_KEY, current); } catch (_) {}
    }
    if (trigger) {
      trigger.setAttribute('aria-label', 'Темы сайта. Сейчас: ' + theme.name);
      trigger.title = 'Оформление: ' + theme.name;
    }
    if (dialog) {
      dialog.querySelectorAll('[data-bx-theme]').forEach(function (button) {
        var selected = button.getAttribute('data-bx-theme') === current;
        button.setAttribute('aria-pressed', String(selected));
        button.querySelector('.bxThemeSelected').textContent = selected ? 'Выбрана' : '';
      });
    }
    return true;
  }

  // Applied synchronously from <head>, before the page's styles are painted.
  // A direct theme link becomes this browser's preference for later pages.
  applyTheme(current, true);

  function focusable() {
    return Array.from(dialog.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter(function (element) { return !element.hidden; });
  }

  function hideBackgroundForFallback() {
    hiddenSiblings = [];
    Array.from(document.body.children).forEach(function (element) {
      if (element === dialog || element === backdrop || element === announcer || /^(SCRIPT|STYLE|LINK)$/.test(element.tagName)) return;
      hiddenSiblings.push({ element: element, inert: element.inert, ariaHidden: element.getAttribute('aria-hidden') });
      if ('inert' in element) element.inert = true;
      else element.setAttribute('aria-hidden', 'true');
    });
  }

  function restoreBackground() {
    hiddenSiblings.forEach(function (entry) {
      if ('inert' in entry.element) entry.element.inert = entry.inert;
      if (entry.ariaHidden === null) entry.element.removeAttribute('aria-hidden');
      else entry.element.setAttribute('aria-hidden', entry.ariaHidden);
    });
    hiddenSiblings = [];
  }

  function closePanel() {
    if (!opened) return;
    opened = false;
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    dialog.removeAttribute('open');
    dialog.classList.remove('bxThemeFallback');
    backdrop.hidden = true;
    restoreBackground();
    document.body.style.overflow = previousOverflow;
    trigger.setAttribute('aria-expanded', 'false');
    var returnTo = previousFocus && previousFocus.isConnected ? previousFocus : trigger;
    if (returnTo && typeof returnTo.focus === 'function') returnTo.focus({ preventScroll: true });
  }

  function openPanel() {
    if (opened) return;
    previousFocus = document.activeElement;
    previousOverflow = document.body.style.overflow;
    opened = true;
    var nativeModal = false;
    if (typeof dialog.showModal === 'function') {
      try { dialog.showModal(); nativeModal = true; } catch (_) {}
    }
    if (!nativeModal) {
      dialog.setAttribute('open', '');
      dialog.classList.add('bxThemeFallback');
      backdrop.hidden = false;
      hideBackgroundForFallback();
    }
    document.body.style.overflow = 'hidden';
    trigger.setAttribute('aria-expanded', 'true');
    var chosen = dialog.querySelector('[data-bx-theme="' + current + '"]');
    (chosen || dialog.querySelector('.bxThemeClose')).focus();
  }

  function buildPanel() {
    if (document.getElementById('bxThemeDialog')) return;
    var navigation = document.querySelector('.navin');
    if (!navigation || !document.body) return;

    trigger = document.createElement('button');
    trigger.className = 'themeTrigger';
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', 'bxThemeDialog');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1.3" fill="currentColor"/><rect x="11" y="1.5" width="5.5" height="5.5" rx="1.3" stroke="currentColor"/><rect x="1.5" y="11" width="5.5" height="5.5" rx="1.3" stroke="currentColor"/><circle cx="13.75" cy="13.75" r="2.75" fill="currentColor"/></svg><span>Темы</span>';
    navigation.appendChild(trigger);

    dialog = document.createElement('dialog');
    dialog.id = 'bxThemeDialog';
    dialog.className = 'bxThemeDialog';
    dialog.setAttribute('aria-labelledby', 'bxThemeTitle');
    dialog.setAttribute('aria-describedby', 'bxThemeDescription');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<div class="bxThemeHeading"><div><p class="bxThemeEyebrow">ОФОРМЛЕНИЕ САЙТА</p><h2 id="bxThemeTitle">Семь характеров BX</h2></div><button class="bxThemeClose" type="button" aria-label="Закрыть выбор темы"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button></div><p class="bxThemeDescription" id="bxThemeDescription">Выбери настроение. Оформление изменится сразу.</p><div class="bxThemeGrid">' + THEMES.map(function (theme) {
      return '<button class="bxThemeOption" type="button" data-bx-theme="' + theme.id + '" aria-pressed="false" style="--bx-preview-bg:' + theme.background + ';--bx-preview-accent:' + theme.accent + ';--bx-preview-ink:' + theme.ink + '"><span class="bxThemePreview bxThemePreview--' + theme.id + '" aria-hidden="true"><span class="bxThemeMiniWord">BX</span><span class="bxThemeMiniLine"></span><span class="bxThemeMiniShape"></span><span class="bxThemeMiniFoot"></span></span><span class="bxThemeOptionLabel"><b>' + theme.name + '</b><span class="bxThemeSelected"></span></span><span class="bxThemeOptionDescription">' + theme.description + '</span></button>';
    }).join('') + '</div><p class="bxThemeFootnote">Выбор сохраняется на этом устройстве.</p>';

    backdrop = document.createElement('div');
    backdrop.className = 'bxThemeBackdrop';
    backdrop.hidden = true;
    backdrop.setAttribute('aria-hidden', 'true');
    announcer = document.createElement('div');
    announcer.className = 'bxThemeAnnouncer';
    announcer.setAttribute('aria-live', 'polite');
    announcer.setAttribute('aria-atomic', 'true');
    document.body.appendChild(backdrop);
    document.body.appendChild(dialog);
    document.body.appendChild(announcer);

    trigger.addEventListener('click', openPanel);
    backdrop.addEventListener('click', closePanel);
    dialog.querySelector('.bxThemeClose').addEventListener('click', closePanel);
    dialog.addEventListener('cancel', function (event) { event.preventDefault(); closePanel(); });
    dialog.addEventListener('close', closePanel);
    dialog.addEventListener('click', function (event) {
      if (event.target !== dialog) return;
      var box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) closePanel();
    });
    dialog.querySelectorAll('[data-bx-theme]').forEach(function (button) {
      button.addEventListener('click', function () {
        var id = button.getAttribute('data-bx-theme');
        if (applyTheme(id, true)) {
          announcer.textContent = 'Выбрана тема «' + themeById(id).name + '».';
          closePanel();
        }
      });
    });
    document.addEventListener('keydown', function (event) {
      if (!opened) return;
      if (event.key === 'Escape') { event.preventDefault(); closePanel(); return; }
      if (event.key === 'Tab') {
        var elements = focusable();
        var first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          event.preventDefault(); last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          event.preventDefault(); first.focus();
        }
      }
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && document.activeElement && document.activeElement.hasAttribute('data-bx-theme')) {
        var choices = Array.from(dialog.querySelectorAll('[data-bx-theme]'));
        var index = choices.indexOf(document.activeElement);
        var step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' ? -2 : 2;
        event.preventDefault();
        choices[(index + step + choices.length) % choices.length].focus();
      }
    });
    applyTheme(current, false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildPanel, { once: true });
  else buildPanel();
})(typeof window !== 'undefined' ? window : null);
