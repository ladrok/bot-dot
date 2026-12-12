// botdot kit (#400): the few things an interactive page does with botdot, for plain HTML and for Svelte alike.
// Load it before your own script: <script src="kit/botdot-kit.js"></script>. It sets window.botdot:
//   botdot.data()            the page's data.json, parsed (a Promise); {} when it has none
//   botdot.onValues(fn)      fn(values) with the live values of the Board tiles named at publish, now if they came
//                            already and again on each change; values maps each name to { title, data, at }
//   botdot.open(url)         asks the app to open a link out: the owner sees where it leads first
//   botdot.load()            what the page saved last (a Promise): the JSON the app keeps for this page, whichever device
//                            saved it, or null when nothing was saved yet or the page is opened alone
//   botdot.save(data)        saves JSON (at most 256 KB) for this page: it is the same after a reload and on the owner's
//                            other devices, and a new version of the page keeps it. Returns false when it can't be saved,
//                            and while the app has not handed the page its data yet (load() gave up waiting): a page that
//                            started empty never overwrites what was saved
//   botdot.onData(fn)        fn(data) when another of the owner's devices saved something else, after load()
//   botdot.ring(el, pct, label)   draws the hero's ring into el
//   botdot.spark(points)     an SVG sparkline (a string) for a kpi
//   botdot.esc(text)         text made safe to put into innerHTML
// A click on a link to http(s) goes through botdot.open by itself: the sandbox opens nothing on its own.
// The page may fetch a public https API that needs no key and load scripts, styles, fonts and pictures from https (ADR 363);
// plain http is blocked. Never put a key, a token or a password in a page: anyone with its files can read them.
(function () {
  'use strict';
  var last = null;
  var listeners = [];
  var MAX = 256 * 1024; // what the app keeps for a page, as JSON
  var saved = null; // the data as the app last handed it, or as this page last saved it
  var arrived = false; // the app handed some, or load() gave up waiting
  var handed = false; // the app handed the page its data: only then does a save keep anything
  var waiting = [];
  var changed = [];

  // Framed by the web page, or the page of an Android app's own WebView, which has no parent: its user agent says "BotdotApp/".
  var framed = window.parent !== window || (typeof navigator !== 'undefined' && /\bBotdotApp\//.test(navigator.userAgent || ''));

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.botdot === 'data') {
      var first = !arrived;
      arrived = true;
      handed = true;
      saved = d.data === undefined ? null : d.data;
      waiting.splice(0).forEach(function (done) { done(saved); });
      if (!first) changed.forEach(function (fn) { try { fn(saved); } catch (err) { console.error(err); } });
      return;
    }
    if (d.botdot !== 'values' || !d.values || typeof d.values !== 'object') return;
    last = d.values;
    listeners.forEach(function (fn) { try { fn(last); } catch (err) { console.error(err); } });
  });

  function load() {
    if (arrived) return Promise.resolve(saved);
    return new Promise(function (done) {
      waiting.push(done);
      // The app hands the data when the frame has loaded, which waits for its fonts and pictures. Opened alone, or by an app
      // that keeps nothing for pages, nothing will come: framed it waits long, alone it does not wait.
      setTimeout(function () { if (!arrived) { arrived = true; waiting.splice(0).forEach(function (w) { w(saved); }); } }, framed ? 8000 : 0);
    });
  }

  function save(data) {
    var text;
    try { text = JSON.stringify(data); } catch (err) { console.error('botdot.save: not JSON'); return false; }
    if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX) { console.error('botdot.save: JSON of at most 256 KB'); return false; }
    if (!handed) { console.error('botdot.save: the app has not handed this page its data yet'); return false; }
    arrived = true;
    saved = data;
    parent.postMessage({ botdot: 'save', data: data }, '*');
    return true;
  }

  function onData(fn) {
    changed.push(fn);
    return function () { changed = changed.filter(function (f) { return f !== fn; }); };
  }

  // On the Board the page sits in a card as high as it says it is: its content, not the card's.
  var sent = 0;
  function report() {
    var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (h > 0 && h !== sent) { sent = h; parent.postMessage({ botdot: 'height', height: h }, '*'); }
  }
  if (framed) {
    document.documentElement.classList.add('botdot-framed');
    document.addEventListener('DOMContentLoaded', function () {
      report();
      if (window.ResizeObserver) new ResizeObserver(report).observe(document.documentElement);
    });
    window.addEventListener('load', report);
  }

  function data() {
    return fetch('data.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .catch(function () { return {}; });
  }

  function onValues(fn) {
    listeners.push(fn);
    if (last) fn(last);
    return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
  }

  function open(url) {
    if (!/^https?:\/\//i.test(String(url))) return;
    parent.postMessage({ botdot: 'open', url: String(url) }, '*');
  }

  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || !/^https?:\/\//i.test(a.getAttribute('href'))) return;
    e.preventDefault();
    open(a.href);
  });

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var rings = 0;
  function ring(el, pct, label) {
    var p = Math.max(0, Math.min(100, Number(pct) || 0));
    var r = 62, len = 2 * Math.PI * r, id = 'botdot-ring-' + (++rings);
    el.classList.add('ring');
    el.innerHTML =
      '<svg viewBox="0 0 150 150" aria-hidden="true">' +
      '<defs><linearGradient id="' + id + '"><stop offset="0" stop-color="#45c78e"/><stop offset="1" stop-color="#378add"/></linearGradient></defs>' +
      '<circle cx="75" cy="75" r="' + r + '" stroke="#1d1d1d" stroke-width="12" fill="none"/>' +
      '<circle cx="75" cy="75" r="' + r + '" stroke="url(#' + id + ')" stroke-width="12" fill="none" stroke-linecap="round" ' +
      'stroke-dasharray="' + (len * p / 100).toFixed(1) + ' ' + len.toFixed(1) + '" transform="rotate(-90 75 75)"/></svg>' +
      '<div class="c"><div><b>' + Math.round(p) + '%</b><span>' + esc(label || '') + '</span></div></div>';
  }

  function spark(points) {
    var v = (points || []).map(Number).filter(function (n) { return isFinite(n); });
    if (v.length < 2) return '';
    var min = Math.min.apply(null, v), max = Math.max.apply(null, v), span = max - min || 1;
    var d = v.map(function (n, i) {
      return (i ? 'L' : 'M') + (i * 100 / (v.length - 1)).toFixed(1) + ' ' + (28 - (n - min) * 26 / span).toFixed(1);
    }).join(' ');
    return '<svg class="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">' +
      '<path d="' + d + '" fill="none" stroke="#378add" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>';
  }

  window.botdot = { data: data, onValues: onValues, open: open, load: load, save: save, onData: onData, ring: ring, spark: spark, esc: esc };
})();
