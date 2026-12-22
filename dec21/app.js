/* Three weird weekend walks: map, mile strip, day switch and opt-in live progress.
   Location never leaves the page: no network calls, no storage, no logging. */
(function (root) {
  'use strict';

  // ---------- geometry core (pure; tested in node) ----------
  var R = 6371008.8, MI = 1609.344;
  function rad(d) { return d * Math.PI / 180; }
  function hav(a, b) {
    var dl = rad(b[1] - a[1]), dn = rad(b[0] - a[0]);
    var h = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function cumulative(c) { var out = [0]; for (var i = 1; i < c.length; i++) out.push(out[i - 1] + hav(c[i - 1], c[i])); return out; }
  // all projections of p onto each segment: [{along, dist, seg}]
  function projections(line, cm, p) {
    var k = 111320 * Math.cos(rad(p[1])), ky = 110540, out = [];
    for (var i = 0; i < line.length - 1; i++) {
      var ax = (line[i][0] - p[0]) * k, ay = (line[i][1] - p[1]) * ky;
      var bx = (line[i + 1][0] - p[0]) * k, by = (line[i + 1][1] - p[1]) * ky;
      var dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2));
      out.push({ along: cm[i] + t * (cm[i + 1] - cm[i]), dist: Math.hypot(ax + t * dx, ay + t * dy), seg: i });
    }
    return out;
  }
  // collapse per-segment projections into distinct candidate positions (local minima of distance, >120 m apart along)
  function candidates(P, corridor) {
    var near = P.filter(function (q) { return q.dist <= corridor; }).sort(function (a, b) { return a.dist - b.dist; });
    var picked = [];
    near.forEach(function (q) {
      if (!picked.some(function (r) { return Math.abs(r.along - q.along) < 120; })) picked.push(q);
    });
    return picked;
  }
  function pointAt(line, cm, along) {
    for (var i = 0; i < cm.length - 1; i++) if (cm[i + 1] >= along) {
      var t = (along - cm[i]) / Math.max(cm[i + 1] - cm[i], 1e-9);
      return [line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])];
    }
    return line[line.length - 1];
  }

  /* Tracker: turns fixes into a state.
     states: idle | waiting | on-route | low-accuracy | stale | off-route | ambiguous | near-finish | finished | denied | manual */
  function Tracker(line, opts) {
    opts = opts || {};
    this.line = line; this.cm = cumulative(line); this.total = this.cm[this.cm.length - 1];
    this.loop = hav(line[0], line[line.length - 1]) < 150;
    this.maxAcc = opts.maxAccuracy || 75;     // m; worse fixes are not used
    this.staleMs = opts.staleMs || 60000;
    this.maxSpeed = opts.maxSpeed || 3.5;     // m/s, generous walking/jogging
    this.offAfter = opts.offAfter || 2;       // consecutive off-corridor fixes
    this.jumpConfirm = opts.jumpConfirm || 3; // consecutive consistent fixes to accept a jump
    this.reset();
  }
  Tracker.prototype.reset = function () {
    this.along = null; this.maxAlong = 0; this.lastT = null; this.state = 'idle';
    this.offCount = 0; this.pending = null; this.choices = null; this.lastFix = null; this.finished = false; this.dist = null;
  };
  Tracker.prototype.corridor = function (acc) { return Math.max(35, Math.min(90, acc * 1.5 + 15)); };
  Tracker.prototype.update = function (fix) {
    // fix: {lon, lat, accuracy, t}
    this.lastFix = fix;
    if (this.finished) return this.out('finished');
    if (fix.accuracy > this.maxAcc) return this.out('low-accuracy');
    var p = [fix.lon, fix.lat], P = projections(this.line, this.cm, p);
    var C = candidates(P, this.corridor(fix.accuracy));
    var nearest = P.reduce(function (a, b) { return a.dist < b.dist ? a : b; });
    this.dist = nearest.dist;
    if (!C.length) {
      this.offCount++;
      if (this.offCount >= this.offAfter || this.along === null) { this.offNearest = nearest.along; return this.out('off-route'); }
      return this.out(this.state);
    }
    this.offCount = 0;
    var self = this, chosen = null, corr = this.corridor(fix.accuracy);
    var near = P.filter(function (q) { return q.dist <= corr; });
    if (this.along === null) {
      // first fix: on a loop, the start and the finish overlap; prefer the start
      var Cs = C;
      // a first fix at the start counts as the start, even where the route comes back past it later
      var atStart = near.filter(function (q) { return q.along < 200; });
      if (atStart.length) chosen = atStart.reduce(function (a, b) { return a.dist <= b.dist ? a : b; });
      else if (Cs.length === 1) chosen = Cs[0];
      else {
        // different passes of the same street (out-and-back): ask
        this.choices = Cs.map(function (q) { return q.along; }).sort(function (a, b) { return a - b; });
        return this.out('ambiguous');
      }
    } else {
      var dtS = this.lastT === null ? 60 : Math.max(1, (fix.t - this.lastT) / 1000);
      var reach = dtS * this.maxSpeed + fix.accuracy + 60;
      var cont = near.filter(function (q) { return q.along >= self.along - Math.max(150, reach) && q.along <= self.along + reach; });
      if (cont.length) {
        // assume forward walking: mirrored points on an out-and-back resolve to the forward pass;
        // a backward move wins only when it fits clearly better (real backtracking off the overlap)
        var pred = this.along + 1.2 * dtS, cur = this.along, backPen = 12 + fix.accuracy;
        var cost = function (q) { return q.dist + 0.03 * Math.abs(q.along - pred) + (q.along < cur - 10 ? backPen : 0); };
        chosen = cont.reduce(function (a, b) { return cost(a) <= cost(b) ? a : b; });
        this.pending = null;
      } else {
        // jump: only accept after several consistent fixes
        var best = C[0];
        if (this.pending && Math.abs(this.pending.along - best.along) < 200) this.pending.n++;
        else this.pending = { along: best.along, n: 1 };
        if (this.pending.n >= this.jumpConfirm) { chosen = best; this.pending = null; }
        else return this.out('jump-check');
      }
    }
    this.choices = null;
    this.along = chosen.along; this.lastT = fix.t;
    this.maxAlong = Math.max(this.maxAlong, this.along);
    if (this.total - this.along < 120 && this.maxAlong > this.total * 0.6) return this.out('near-finish');
    return this.out('on-route');
  };
  Tracker.prototype.choose = function (along) { this.along = along; this.maxAlong = Math.max(this.maxAlong, along); this.choices = null; this.lastT = this.lastFix ? this.lastFix.t : null; return this.out('on-route'); };
  Tracker.prototype.check = function (now) {
    // called on a timer; marks stale when no usable fix arrives
    if (this.state === 'idle' || this.state === 'finished' || this.state === 'manual' || this.state === 'denied') return this.state;
    var last = this.lastFix ? this.lastFix.t : null;
    if (last !== null && now - last > this.staleMs) this.state = 'stale';
    return this.state;
  };
  Tracker.prototype.setManual = function (along) { this.along = along; this.maxAlong = Math.max(this.maxAlong, along); this.state = 'manual'; return this.snapshot(); };
  Tracker.prototype.finish = function () { this.finished = true; this.state = 'finished'; return this.snapshot(); };
  Tracker.prototype.out = function (s) { this.state = s; return this.snapshot(); };
  Tracker.prototype.snapshot = function () {
    return { state: this.state, along: this.along, maxAlong: this.maxAlong, total: this.total, dist: this.dist, choices: this.choices, offNearest: this.offNearest };
  };

  var Core = { hav: hav, cumulative: cumulative, projections: projections, candidates: candidates, pointAt: pointAt, Tracker: Tracker, MI: MI };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Core; return; }
  root.WalkCore = Core;

  // ---------- page ----------
  var dataEl = document.getElementById('route-data');
  if (!dataEl) return;
  var D = JSON.parse(dataEl.textContent);
  var body = document.body;
  body.classList.add('js');
  var variant = 'main', map = null, lineLayer = null, pinLayer = null, meMarker = null, meCircle = null;
  var tracker = new Tracker(D.variants.main.coords), watchId = null, timer = null, mode = 'idle';
  var statusEl = document.querySelector('.tstatus'), choicesEl = document.querySelector('.tchoices');
  var trackerEl = document.querySelector('.tracker');
  if (trackerEl) trackerEl.hidden = false;

  // day switch: both days stay in the HTML; JS only emphasizes one
  function setDay(d) { body.setAttribute('data-day', d); }
  document.querySelectorAll('input[name=day]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) setDay(r.value); });
    if (r.checked) setDay(r.value);
  });

  // map
  function initMap() {
    var el = document.getElementById('map');
    if (!root.L || !el) { body.classList.add('nomap'); return; }
    el.hidden = false;
    map = L.map(el, { scrollWheelZoom: false, tap: true });
    var loaded = 0, failed = 0;
    var tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });
    tiles.on('tileload', function () { loaded++; document.querySelector('.tilenote').hidden = true; body.classList.remove('notiles'); });
    tiles.on('tileerror', function () { failed++; if (!loaded && failed >= 3) { document.querySelector('.tilenote').hidden = false; body.classList.add('notiles'); } });
    tiles.addTo(map);
    setTimeout(function () { if (!loaded) { document.querySelector('.tilenote').hidden = false; body.classList.add('notiles'); } }, 8000);
    drawVariant();
  }
  function drawVariant() {
    if (!map) return;
    var v = D.variants[variant];
    if (lineLayer) map.removeLayer(lineLayer);
    if (pinLayer) map.removeLayer(pinLayer);
    lineLayer = L.polyline(v.coords.map(function (p) { return [p[1], p[0]]; }), { color: '#c0392b', weight: 4, opacity: 0.85 }).addTo(map);
    pinLayer = L.layerGroup().addTo(map);
    v.stops.forEach(function (s) {
      var m = L.marker([s.coord[1], s.coord[0]], {
        icon: L.divIcon({ className: 'pinicon', html: '<span>' + s.pin + '</span>', iconSize: [26, 26] }),
        title: s.pin + '. ' + s.name, keyboard: true, alt: s.name
      });
      m.bindPopup('<b>' + s.pin + '. ' + esc(s.name) + '</b><br>mile ' + s.mile.toFixed(1) + '<br><a href="#stop-' + s.id + '">Details</a>');
      m.addTo(pinLayer);
    });
    map.fitBounds(lineLayer.getBounds(), { padding: [16, 16] });
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  document.querySelectorAll('input[name=variant]').forEach(function (r) {
    r.addEventListener('change', function () {
      if (!r.checked) return;
      variant = r.value; body.setAttribute('data-variant', variant);
      drawVariant(); stopTracking(true);
      tracker = new Tracker(D.variants[variant].coords); fillManual();
      say('Route switched to ' + D.variants[variant].label + '. Progress reset.');
    });
  });

  // mile strip <-> map
  document.querySelectorAll('.mspins a').forEach(function (a) {
    a.addEventListener('click', function () {
      var s = D.variants.main.stops.filter(function (x) { return x.id === a.dataset.stop; })[0];
      if (map && s) map.setView([s.coord[1], s.coord[0]], 16);
    });
  });

  // ---------- live progress ----------
  function say(t) { if (statusEl) statusEl.textContent = t; }
  function stopsOf() { return D.variants[variant].stops; }
  function nextStop(along) {
    var mi = along / MI, st = stopsOf();
    for (var i = 0; i < st.length; i++) if (st[i].mile > mi + 0.02) return st[i];
    return null;
  }
  function render(s) {
    var v = D.variants[variant], mi = s.along === null ? null : s.along / MI;
    choicesEl.hidden = true; choicesEl.innerHTML = '';
    var where = mi === null ? '' : 'Mile ' + mi.toFixed(1) + ' of ' + v.miles.toFixed(1) + '. ';
    var ns = s.along === null ? null : nextStop(s.along);
    var nxt = ns ? 'Next: ' + ns.pin + '. ' + ns.name + ' in ' + Math.max(0, ns.mile - mi).toFixed(1) + ' mi.' : (mi !== null ? 'No more stops; the finish is ahead.' : '');
    var msg = {
      'on-route': where + nxt,
      'manual': 'Set by hand. ' + where + nxt,
      'low-accuracy': 'GPS signal is weak (±' + (tracker.lastFix ? Math.round(tracker.lastFix.accuracy) : '?') + ' m). Waiting for a better fix. ' + (mi !== null ? 'Last known: ' + where : ''),
      'stale': 'No new position for over a minute. ' + (mi !== null ? 'Last known: ' + where : '') + 'Check that location is on, or set your spot by hand.',
      'off-route': 'You look about ' + Math.round(s.dist) + ' m off the route. The nearest point on it is near mile ' + ((s.offNearest || 0) / MI).toFixed(1) + '.',
      'jump-check': 'Your position jumped. Checking a few more readings before moving you. ' + (mi !== null ? 'Still showing ' + where : ''),
      'ambiguous': 'This street is walked more than once. Which part are you on?',
      'near-finish': where + 'You are near the finish. Tap Finish walk when you are done.',
      'finished': 'Walk finished. Nice work.',
      'waiting': 'Waiting for your position…',
      'denied': 'Location permission was denied. You can still set your spot by hand below.',
      'unavailable': 'Location isn\'t available on this device or page. Set your spot by hand below.',
      'idle': 'Not tracking.'
    }[s.state] || '';
    say(msg);
    if (s.state === 'ambiguous' && s.choices) {
      choicesEl.hidden = false;
      s.choices.forEach(function (al) {
        var b = document.createElement('button'); b.type = 'button';
        var ns2 = nextStop(al);
        b.textContent = 'Mile ' + (al / MI).toFixed(1) + (ns2 ? ' (heading to ' + ns2.name + ')' : '');
        b.addEventListener('click', function () { render(tracker.choose(al)); });
        choicesEl.appendChild(b);
      });
    }
    // strip and map
    var bar = document.querySelector('.ms-progress');
    if (bar && variant === 'main') {
      var w = (s.maxAlong / tracker.total) * 980; bar.setAttribute('width', Math.max(0, w).toFixed(1));
    }
    document.querySelectorAll('.stop.passed').forEach(function (e) { e.classList.remove('passed'); });
    if (s.along !== null) stopsOf().forEach(function (st) { if (st.mile * MI <= s.maxAlong + 30) { var e = document.getElementById('stop-' + st.id); if (e) e.classList.add('passed'); } });
    if (map && tracker.lastFix && mode !== 'manual') {
      var ll = [tracker.lastFix.lat, tracker.lastFix.lon];
      if (!meMarker) { meCircle = L.circle(ll, { radius: tracker.lastFix.accuracy, weight: 1, color: '#1f6feb', fillOpacity: 0.1 }).addTo(map); meMarker = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#1f6feb', fillOpacity: 1 }).addTo(map); }
      else { meMarker.setLatLng(ll); meCircle.setLatLng(ll).setRadius(tracker.lastFix.accuracy); }
    } else if (map && mode === 'manual' && s.along !== null) {
      var pt = pointAt(tracker.line, tracker.cm, s.along), ll2 = [pt[1], pt[0]];
      if (!meMarker) meMarker = L.circleMarker(ll2, { radius: 7, color: '#fff', weight: 2, fillColor: '#6e7781', fillOpacity: 1 }).addTo(map); else meMarker.setLatLng(ll2);
      if (meCircle) { map.removeLayer(meCircle); meCircle = null; }
    }
  }
  function onFix(pos) {
    if (mode === 'manual') return;
    var c = pos.coords;
    render(tracker.update({ lon: c.longitude, lat: c.latitude, accuracy: c.accuracy, t: pos.timestamp || Date.now() }));
    if (mode === 'locate') { stopTracking(false); }
  }
  function onErr(e) {
    if (e.code === 1) { tracker.state = 'denied'; render(tracker.snapshot()); stopTracking(false); }
    else if (e.code === 3) { /* timeout: stale timer handles it */ }
    else { tracker.state = 'unavailable'; render(tracker.snapshot()); }
  }
  function startTracking(once) {
    if (!('geolocation' in navigator)) { tracker.state = 'unavailable'; render(tracker.snapshot()); return; }
    if (!window.isSecureContext) { tracker.state = 'unavailable'; render(tracker.snapshot()); say('Location needs the page served over HTTPS (or localhost). Set your spot by hand below.'); return; }
    stopTracking(false);
    mode = once ? 'locate' : 'walk';
    tracker.state = 'waiting'; render(tracker.snapshot());
    watchId = navigator.geolocation.watchPosition(onFix, onErr, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    if (!once) {
      timer = setInterval(function () { var st = tracker.check(Date.now()); if (st === 'stale') render(tracker.snapshot()); }, 10000);
      btn('stop').disabled = false;
    }
  }
  function stopTracking(clearUi) {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null; if (timer) clearInterval(timer); timer = null;
    if (btn('stop')) btn('stop').disabled = true;
    if (mode !== 'manual') mode = 'idle';
    if (clearUi) { if (meMarker && map) map.removeLayer(meMarker); if (meCircle && map) map.removeLayer(meCircle); meMarker = meCircle = null; }
  }
  function btn(a) { return document.querySelector('[data-act=' + a + ']'); }
  function fillManual() {
    var sel = btn('setstop'); if (!sel) return;
    sel.innerHTML = '<option value="">Choose a stop…</option><option value="0">Start</option>' +
      stopsOf().map(function (s) { return '<option value="' + (s.mile * MI) + '">' + s.pin + '. ' + esc(s.name) + ' (mile ' + s.mile.toFixed(1) + ')</option>'; }).join('');
  }
  function manualTo(al) { stopTracking(false); mode = 'manual'; render(tracker.setManual(al)); }
  if (trackerEl) {
    fillManual();
    btn('locate').addEventListener('click', function () { startTracking(true); });
    btn('start').addEventListener('click', function () { startTracking(false); });
    btn('stop').addEventListener('click', function () { stopTracking(false); say('Stopped. ' + (tracker.along !== null ? 'Last: mile ' + (tracker.along / MI).toFixed(1) + '.' : '')); });
    btn('reset').addEventListener('click', function () { stopTracking(true); mode = 'idle'; tracker.reset(); render(tracker.snapshot()); btn('setstop').value = ''; });
    btn('setstop').addEventListener('change', function (e) { if (e.target.value !== '') manualTo(+e.target.value); });
    btn('next').addEventListener('click', function () { var al = tracker.along || 0, n = nextStop(al); manualTo(n ? n.mile * MI : tracker.total); });
    btn('prev').addEventListener('click', function () {
      var al = tracker.along || 0, st = stopsOf(), p = 0;
      st.forEach(function (s) { if (s.mile * MI < al - 30) p = s.mile * MI; });
      manualTo(p);
    });
    btn('finish').addEventListener('click', function () { stopTracking(false); render(tracker.finish()); });
  }
  initMap();
})(this);
