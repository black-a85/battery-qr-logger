(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'batteryQr.log.v1', SKEY = 'batteryQr.settings.v1';

  var log = [];            // {code, raw, ts, loc, src}
  var settings = { loc: '', dupOk: false, multiOk: false, sound: true, pattern: '' };

  /* ---------- storage ---------- */
  function saveLog() { try { localStorage.setItem(KEY, JSON.stringify(log)); } catch (e) {} }
  function saveSettings() { try { localStorage.setItem(SKEY, JSON.stringify(settings)); } catch (e) {} }
  function loadAll() {
    try { var a = JSON.parse(localStorage.getItem(KEY) || '[]'); if (Array.isArray(a)) log = a; } catch (e) {}
    try { var s = JSON.parse(localStorage.getItem(SKEY) || '{}'); if (s && typeof s === 'object') Object.keys(settings).forEach(function (k) { if (k in s) settings[k] = s[k]; }); } catch (e) {}
  }

  /* ---------- helpers ---------- */
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(d) {
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
  }
  function esc(t) { return String(t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function say(kind, html) { var s = $('status'); s.className = kind || ''; s.innerHTML = html; }

  var actx = null;
  function beep(freq) {
    if (!settings.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = freq || 880; g.gain.value = 0.08; o.connect(g); g.connect(actx.destination);
      o.start(); o.stop(actx.currentTime + 0.12);
    } catch (e) {}
    try { navigator.vibrate && navigator.vibrate(freq && freq < 500 ? [60, 40, 60] : 40); } catch (e) {}
  }
  function flash(cls) {
    var v = $('viewport'); v.classList.add(cls);
    setTimeout(function () { v.classList.remove(cls); }, 450);
  }

  /* ---------- adding codes ---------- */
  function extract(raw) {
    if (settings.pattern) {
      try { var m = new RegExp(settings.pattern).exec(raw); if (m) return { code: m[0], matched: true }; } catch (e) {}
      return { code: raw, matched: false };
    }
    return { code: raw, matched: true };
  }
  function addCode(rawIn, src) {
    var raw = String(rawIn || '').trim();
    if (!raw) return 'empty';
    var ex = extract(raw), code = ex.code;
    if (!settings.dupOk) {
      for (var i = 0; i < log.length; i++) {
        if (log[i].code === code) {
          say('warn', '<b>Duplicate, not added:</b> <span class="mono">' + esc(code) + '</span><br>Already logged as #' + (i + 1) + ' at ' + esc(log[i].ts) + '.');
          beep(330); flash('dup');
          return 'dup';
        }
      }
    }
    log.push({ code: code, raw: raw, ts: stamp(new Date()), loc: settings.loc.trim(), src: src });
    saveLog(); render();
    say(ex.matched ? 'ok' : 'warn',
      '<b>Logged #' + log.length + ':</b> <span class="mono">' + esc(code) + '</span>' +
      (ex.matched ? '' : '<br>Your serial pattern did not match, so the full QR text was saved.'));
    beep(880); flash('hit');
    return 'ok';
  }

  /* ---------- live camera ---------- */
  var video = $('video'), stream = null, track = null, running = false, wanted = false;
  var detector = null, detectorTried = false, rafId = 0, lastTick = 0, busy = false, tickN = 0;
  var seen = {};                       // raw -> last time it was in view
  var torchOn = false, wakeLock = null;
  var cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });

  function camMsg(t) { $('camMsg').textContent = t; }
  function setCamUI() {
    $('viewport').classList.toggle('live', running);
    $('camBtn').textContent = running ? 'Stop scanning' : 'Start scanning';
    $('camBtn').classList.toggle('pri', !running);
  }

  async function initDetector() {
    if (detectorTried) return; detectorTried = true;
    try {
      if ('BarcodeDetector' in window) {
        var f = await BarcodeDetector.getSupportedFormats();
        if (f.indexOf('qr_code') >= 0) detector = new BarcodeDetector({ formats: ['qr_code'] });
      }
    } catch (e) { detector = null; }
  }

  async function startCamera() {
    if (running) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camMsg('This browser cannot open the camera here. Use "Read from photos" below.');
      say('bad', '<b>No camera access.</b> Open the app from its https address in Chrome, or use "Read from photos".');
      return;
    }
    try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch (e) {}
    await initDetector();
    camMsg('Starting camera...');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      });
    } catch (e) {
      var n = e && e.name, msg;
      if (n === 'NotAllowedError' || n === 'SecurityError') msg = 'Camera permission was denied. Allow it in the browser site settings, then tap Start scanning again.';
      else if (n === 'NotFoundError' || n === 'OverconstrainedError') msg = 'No camera found on this device.';
      else if (n === 'NotReadableError') msg = 'The camera is busy in another app. Close it and try again.';
      else msg = 'Could not start the camera (' + (n || 'error') + ').';
      camMsg(msg); say('bad', '<b>' + esc(msg) + '</b>');
      wanted = false; return;
    }
    video.srcObject = stream;
    try { await video.play(); } catch (e) {}
    track = stream.getVideoTracks()[0];
    running = true; wanted = true; setCamUI();
    try {
      var caps = track.getCapabilities ? track.getCapabilities() : {};
      $('torchBtn').hidden = !caps.torch; torchOn = false; $('torchBtn').textContent = 'Torch off';
    } catch (e) { $('torchBtn').hidden = true; }
    try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
    if (!detector && !window.jsQR) say('bad', '<b>No QR decoder loaded.</b> Reload the page.');
    else say('', 'Scanning. Hold the QR code inside the corners.');
    rafId = requestAnimationFrame(loop);
  }

  function stopCamera(keepWanted) {
    running = false; if (!keepWanted) wanted = false;
    cancelAnimationFrame(rafId);
    try { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    stream = null; track = null; video.srcObject = null;
    try { if (wakeLock) wakeLock.release(); } catch (e) {} wakeLock = null;
    $('torchBtn').hidden = true;
    camMsg('Camera is off'); setCamUI();
  }

  function loop(ts) {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    if (ts - lastTick < 100 || busy || video.readyState < 2 || !video.videoWidth) return;
    lastTick = ts; scanFrame();
  }

  function jsqrFrame() {
    var w = video.videoWidth, h = video.videoHeight, k = Math.min(1, 800 / Math.max(w, h));
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    cx.drawImage(video, 0, 0, cv.width, cv.height);
    var d = cx.getImageData(0, 0, cv.width, cv.height);
    var q = window.jsQR(d.data, d.width, d.height, { inversionAttempts: (tickN % 4 === 0) ? 'attemptBoth' : 'dontInvert' });
    return q && q.data ? q.data : null;
  }

  async function scanFrame() {
    busy = true; tickN++;
    try {
      var codes = [];
      if (detector) {
        var r = await detector.detect(video);
        if (r.length > 1 && !settings.multiOk) {
          var mx = video.videoWidth / 2, my = video.videoHeight / 2;
          r.sort(function (a, b) {
            var da = Math.hypot(a.boundingBox.x + a.boundingBox.width / 2 - mx, a.boundingBox.y + a.boundingBox.height / 2 - my);
            var db = Math.hypot(b.boundingBox.x + b.boundingBox.width / 2 - mx, b.boundingBox.y + b.boundingBox.height / 2 - my);
            return da - db;
          });
          r = [r[0]];
        }
        codes = r.map(function (b) { return b.rawValue; }).filter(Boolean);
      }
      if (!codes.length && window.jsQR && (!detector || tickN % 3 === 0)) {
        var q = jsqrFrame(); if (q) codes = [q];
      }
      codes.forEach(onSeen);
    } catch (e) { /* skip frame */ }
    busy = false;
  }

  function onSeen(raw) {
    var now = Date.now(), t = seen[raw];
    seen[raw] = now;
    if (t && now - t < 3000) return;          // same code still in view: ignore until it has left for 3 s
    addCode(raw, 'camera');
  }

  $('camBtn').addEventListener('click', function () { running ? stopCamera() : startCamera(); });
  $('torchBtn').addEventListener('click', async function () {
    try {
      torchOn = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      $('torchBtn').textContent = torchOn ? 'Torch on' : 'Torch off';
    } catch (e) { torchOn = false; $('torchBtn').textContent = 'Torch off'; say('warn', 'Torch is not available on this camera.'); }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (running) stopCamera(true); }
    else if (wanted && !running) startCamera();
  });

  /* ---------- photos (backup) ---------- */
  function toBitmap(file) {
    if (window.createImageBitmap) return createImageBitmap(file).catch(function () { return viaImg(file); });
    return viaImg(file);
  }
  function viaImg(file) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(file), im = new Image();
      im.onload = function () { URL.revokeObjectURL(u); res(im); };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('image')); };
      im.src = u;
    });
  }
  function scaled(img, maxSide) {
    var w = img.width || img.naturalWidth, h = img.height || img.naturalHeight, k = Math.min(1, maxSide / Math.max(w, h));
    var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  async function decodePhoto(file) {
    var img = await toBitmap(file), found = [];
    await initDetector();
    function add(v) { if (v && found.indexOf(v) < 0) found.push(v); }
    if (detector) {
      try { (await detector.detect(img)).forEach(function (b) { add(b.rawValue); }); } catch (e) {}
      if (!found.length) { try { (await detector.detect(scaled(img, 1600))).forEach(function (b) { add(b.rawValue); }); } catch (e) {} }
      if (found.length) return found;
    }
    if (!window.jsQR) return found;
    var sizes = [1600, 1000, 2400];
    for (var s = 0; s < sizes.length && !found.length; s++) {
      var c = scaled(img, sizes[s]), x = c.getContext('2d', { willReadFrequently: true });
      for (var n = 0; n < 8; n++) {                      // several codes per photo: blank each one, rescan
        var d = x.getImageData(0, 0, c.width, c.height);
        var q = window.jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' });
        if (!q || !q.data) break;
        add(q.data);
        var L = q.location, xs = [L.topLeftCorner.x, L.topRightCorner.x, L.bottomLeftCorner.x, L.bottomRightCorner.x],
          ys = [L.topLeftCorner.y, L.topRightCorner.y, L.bottomLeftCorner.y, L.bottomRightCorner.y];
        var x0 = Math.min.apply(0, xs) - 6, y0 = Math.min.apply(0, ys) - 6;
        x.fillStyle = '#fff'; x.fillRect(x0, y0, Math.max.apply(0, xs) - x0 + 12, Math.max.apply(0, ys) - y0 + 12);
      }
    }
    return found;
  }
  $('photoIn').addEventListener('change', async function () {
    var files = Array.prototype.slice.call(this.files || []); this.value = '';
    if (!files.length) return;
    var added = 0, dups = 0, fails = 0;
    for (var i = 0; i < files.length; i++) {
      say('', 'Reading photo ' + (i + 1) + ' of ' + files.length + '...');
      try {
        var codes = await decodePhoto(files[i]);
        if (!codes.length) { fails++; continue; }
        codes.forEach(function (c) { var r = addCode(c, 'photo'); if (r === 'ok') added++; else if (r === 'dup') dups++; });
      } catch (e) { fails++; }
    }
    if (files.length === 1 && !added && !dups) { say('bad', '<b>No QR code found in that photo.</b> Move closer, keep it in focus, avoid glare.'); beep(330); }
    else if (files.length > 1) say(fails || dups ? 'warn' : 'ok', '<b>Photos done:</b> ' + added + ' logged' + (dups ? ', ' + dups + ' duplicate(s) skipped' : '') + (fails ? ', ' + fails + ' photo(s) with no readable code' : '') + '.');
  });

  /* ---------- manual / handheld scanner ---------- */
  function manualAdd() {
    var v = $('manual').value; if (!v.trim()) return;
    var r = addCode(v, 'manual/scanner'); $('manual').value = '';
    if (r !== 'empty') $('manual').focus();
  }
  $('addBtn').addEventListener('click', manualAdd);
  $('manual').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); manualAdd(); } });

  /* ---------- list ---------- */
  function render() {
    var ul = $('list'); ul.textContent = '';
    for (var i = log.length - 1; i >= 0; i--) (function (i) {
      var e = log[i], li = document.createElement('li'); li.className = 'item';
      var n = document.createElement('div'); n.className = 'n'; n.textContent = i + 1;
      var c = document.createElement('div'); c.className = 'code mono'; c.textContent = e.code;
      var m = document.createElement('div'); m.className = 'meta';
      m.textContent = e.ts + (e.loc ? '  \u00b7  ' + e.loc : '') + '  \u00b7  ' + e.src;
      var x = document.createElement('button'); x.className = 'x'; x.type = 'button';
      x.setAttribute('aria-label', 'Delete entry ' + (i + 1)); x.textContent = '\u00d7';
      var armed = false;
      x.addEventListener('click', function () {
        if (armed) { log.splice(i, 1); saveLog(); render(); say('', 'Entry removed.'); }
        else { armed = true; x.textContent = '?'; x.style.color = 'var(--bad)'; setTimeout(function () { armed = false; x.textContent = '\u00d7'; x.style.color = ''; }, 2500); }
      });
      li.appendChild(n); li.appendChild(c); li.appendChild(x); li.appendChild(m); ul.appendChild(li);
    })(i);
    $('count').textContent = log.length + (log.length === 1 ? ' battery' : ' batteries');
    $('empty').hidden = log.length > 0;
    ['dlBtn', 'shareBtn', 'copyBtn', 'viewBtn', 'clearBtn'].forEach(function (id) { $(id).disabled = !log.length; });
    if (!$('csvText').hidden) $('csvText').value = toCsv();
  }

  /* ---------- CSV ---------- */
  function cell(v) {
    v = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;            // block spreadsheet formula injection
    return '"' + v.replace(/"/g, '""') + '"';
  }
  function toCsv() {
    var withRaw = log.some(function (e) { return e.raw && e.raw !== e.code; });
    var head = ['No', 'Timestamp', 'Code', 'Location', 'Source']; if (withRaw) head.push('Raw QR');
    var rows = [head];
    log.forEach(function (e, i) { var r = [i + 1, e.ts, e.code, e.loc, e.src]; if (withRaw) r.push(e.raw); rows.push(r); });
    return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n') + '\r\n';
  }
  function fname() {
    var d = new Date();
    return 'battery-scan-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.csv';
  }
  function exMsg(t, bad) { var m = $('exportMsg'); m.textContent = t; m.style.color = bad ? 'var(--bad)' : ''; }
  function csvBlob() { return new Blob(['\ufeff' + toCsv()], { type: 'text/csv;charset=utf-8' }); }  // BOM: Excel reads UTF-8

  $('dlBtn').addEventListener('click', function () {
    if (!log.length) return;
    var url = URL.createObjectURL(csvBlob()), a = document.createElement('a');
    a.href = url; a.download = fname(); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    exMsg('CSV downloaded (' + log.length + ' rows). Check your Downloads folder.');
  });
  try {
    var probe = new File(['x'], 'x.csv', { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [probe] })) $('shareBtn').hidden = false;
  } catch (e) {}
  $('shareBtn').addEventListener('click', async function () {
    if (!log.length) return;
    try {
      await navigator.share({ files: [new File([csvBlob()], fname(), { type: 'text/csv' })], title: 'Battery scan log' });
      exMsg('Shared.');
    } catch (e) { if (e && e.name !== 'AbortError') exMsg('Sharing failed. Use Download CSV instead.', true); }
  });
  $('copyBtn').addEventListener('click', async function () {
    if (!log.length) return;
    var t = toCsv(), ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {}
    if (!ok) {
      var ta = $('csvText'); ta.hidden = false; ta.value = t; ta.focus(); ta.select();
      try { ok = document.execCommand('copy'); } catch (e) {}
    }
    exMsg(ok ? 'CSV copied (' + log.length + ' rows). Paste into Excel, Notes or an email.' : 'Copy blocked. The CSV text is shown below: select all and copy.', !ok);
  });
  $('viewBtn').addEventListener('click', function () {
    var ta = $('csvText'); ta.hidden = !ta.hidden;
    if (!ta.hidden) ta.value = toCsv();
    $('viewBtn').textContent = ta.hidden ? 'Show CSV text' : 'Hide CSV text';
  });
  var clearArmed = false;
  $('clearBtn').addEventListener('click', function () {
    var b = $('clearBtn');
    if (!clearArmed) {
      clearArmed = true; b.textContent = 'Tap again to delete all ' + log.length;
      setTimeout(function () { clearArmed = false; b.textContent = 'Clear all'; }, 3500); return;
    }
    clearArmed = false; b.textContent = 'Clear all'; log = []; seen = {}; saveLog(); render(); say('', 'Log cleared.');
  });

  /* ---------- settings ---------- */
  function bindText(id, key) {
    $(id).value = settings[key] || '';
    $(id).addEventListener('input', function () { settings[key] = this.value; saveSettings(); });
  }
  function bindCheck(id, key) {
    $(id).checked = !!settings[key];
    $(id).addEventListener('change', function () { settings[key] = this.checked; saveSettings(); });
  }

  /* ---------- install + offline ---------- */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; $('installBtn').hidden = false; });
  $('installBtn').addEventListener('click', async function () {
    if (!deferred) return; deferred.prompt();
    try { await deferred.userChoice; } catch (e) {}
    deferred = null; $('installBtn').hidden = true;
  });
  window.addEventListener('appinstalled', function () { $('installBtn').hidden = true; });
  if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

  /* ---------- boot ---------- */
  loadAll();
  bindText('loc', 'loc'); bindText('pattern', 'pattern');
  bindCheck('dupOk', 'dupOk'); bindCheck('multiOk', 'multiOk'); bindCheck('sound', 'sound');
  render(); setCamUI();
  if (log.length) say('', 'Restored ' + log.length + ' saved ' + (log.length === 1 ? 'entry' : 'entries') + '. Tap Start scanning to continue.');

  // expose for tests
  window.__bql = { addCode: addCode, toCsv: toCsv, get log() { return log; } };
})();
