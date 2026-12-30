/* ---------- where am I ---------- */
let onRoute = null;
function seen(pos) {
  me = [pos.coords.longitude, pos.coords.latitude];
  if (map) { if (!meMk) { const el = document.createElement('div'); el.className = 'mk me'; el.title = 'You are here'; meMk = new maplibregl.Marker({ element: el }).setLngLat(me).addTo(map); } else meMk.setLngLat(me); }
  onRoute = null;
  if (R) { let bd = 60, bi = -1; const from = seen.last || 0; for (let i = 0; i <= R.P.n; i++) { const d = dist(me, [R.P.lon[i], R.P.lat[i]]) + (i * R.P.ds < from - 300 ? 40 : 0); if (d < bd) { bd = d; bi = i; } } if (bi >= 0) { onRoute = { d: bi * R.P.ds }; seen.last = onRoute.d; } }
  if (R && hoverD == null) drawChart();
}
function locate() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    if (watchId == null) watchId = navigator.geolocation.watchPosition(seen, () => {}, { enableHighAccuracy: true, maximumAge: 5000 });
    navigator.geolocation.getCurrentPosition(p => { seen(p); res(me); }, () => res(me), { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 });
  });
}
const inArea = p => p && p[0] > BOX.w && p[0] < BOX.e && p[1] > BOX.s && p[1] < BOX.n;
const NOLOC = 'Your location isn\u2019t available. Allow it for this site in your browser settings, or tap the map to set a start.';
$('b-locate').onclick = async () => { const p = await locate(); if (!p) return toast(NOLOC, 6000); $('b-locate').setAttribute('aria-pressed', 'true'); go(p, Math.max(map ? map.getZoom() : 0, 14)); };
$('b-here').onclick = async () => { const p = await locate(); if (!p) return toast(NOLOC, 6000); addStop(p, 'My location'); if (S.stops.length === 1) go(p, 14); };

/* ---------- stop search ---------- */
let qT = 0, qN = 0, hits = [];
const ref = () => me || (S.stops[0] ? [S.stops[0].lon, S.stops[0].lat] : midMap());
function localHits(t) {
  const w = t.toLowerCase().split(/\s+/), ok = s => w.every(x => s.toLowerCase().includes(x)), r = ref();
  return [...PARKRUNS.filter(p => ok(p.n + ' parkrun ' + p.at)).map(p => ({ n: p.n + ' parkrun', s: p.at, p: p.p })), ...TRAILS.filter(x => ok(x.n)).map(x => { const q = x.lines.map(l => nearestOnLine(l, r)).sort((a, b) => a.d - b.d)[0]; return { n: x.n, s: 'Closest point on the trail', p: q.p }; }), ...TRACKS.filter(x => ok(x.n + ' ' + x.at)).map(x => ({ n: x.n, s: x.at, p: x.p }))].sort((a, b) => dist(a.p, r) - dist(b.p, r)).slice(0, 4);
}
function showHits() {
  $('hits').hidden = !hits.length && !showHits.msg;
  $('hits').innerHTML = hits.map((h, i) => `<li><button data-i="${i}">${esc(h.n)}<small>${esc(h.s || '')}</small></button></li>`).join('') + (showHits.msg ? `<li class="note" style="padding:4px 10px">${esc(showHits.msg)}</li>` : '');
}
$('q').addEventListener('input', () => {
  const t = $('q').value.trim(), n = ++qN; clearTimeout(qT); showHits.msg = '';
  hits = t.length > 1 ? localHits(t) : []; showHits(); if (t.length < 3) return;
  qT = setTimeout(async () => {
    const r = ref();
    try {
      const j = JSON.parse((await get(`https://api.transitous.org/api/v1/geocode?text=${encodeURIComponent(t)}&place=${r[1].toFixed(3)},${r[0].toFixed(3)}&placeBias=5`, {}, 9000)).text); if (n !== qN) return;
      const far = j.filter(h => inArea([h.lon, h.lat])).slice(0, 7).map(h => ({ n: h.type === 'ADDRESS' && h.houseNumber && h.street ? h.houseNumber + ' ' + h.street : h.name, s: ((h.areas || []).find(a => a.adminLevel >= 9) || (h.areas || []).find(a => a.default) || {}).name || '', p: [h.lon, h.lat] }));
      hits = [...localHits(t), ...far].filter((h, i, a) => a.findIndex(x => x.n === h.n && x.s === h.s) === i); showHits.msg = hits.length ? '' : 'Nothing found around Melbourne. Try a street or suburb, or tap the map.';
    } catch { if (n !== qN) return; showHits.msg = 'Place search isn\u2019t answering. Trails and parkruns still work, or tap the map.'; }
    showHits();
  }, 320);
});
$('hits').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const h = hits[+b.dataset.i]; clearTimeout(qT); qN++; $('q').value = ''; hits = []; showHits.msg = ''; showHits(); $('q').blur(); addStop(h.p, h.n); fit(S.stops.map(s => [s.lon, s.lat])); });
$('q').addEventListener('focus', () => detent('full')); $('q').addEventListener('keydown', e => { if (e.key === 'Enter' && hits.length) $('hits').querySelector('button').click(); if (e.key === 'Escape') { hits = []; showHits(); } });

/* ---------- route controls ---------- */
function seg(id, fn) { $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; setSeg(id, b.dataset.v); fn(b.dataset.v); }); }
function setSeg(id, v) { $(id).querySelectorAll('button').forEach(b => { b.setAttribute('aria-checked', b.dataset.v === v); }); }
seg('mode', v => { change(() => (S.mode = v)); syncPace(); }); $('ins-x').onclick = () => { insertAfter = null; insertNote(); };
seg('ends', v => change(() => { S.end = v; tidy(); }));
$('opts').addEventListener('click', e => { const o = e.target.dataset.o; if (o) change(() => (S.opt[o] = +!S.opt[o])); });
$('surf').onchange = e => change(() => (S.opt.surf = +e.target.value));
function syncOptions() { setSeg('ends', S.end); setSeg('mode', S.mode); $('surf').options[2].text = S.mode === 'ride' ? 'Prefer gravel' : 'Prefer gravel and dirt'; insertNote(); $('opts').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', !!S.opt[b.dataset.o])); $('surf').value = S.opt.surf; }
$('b-rev').onclick = () => { if (S.stops.length > 1) change(() => { if (S.end === 'loop') S.stops = [S.stops[0], ...S.stops.slice(1).reverse()]; else S.stops.reverse(); }); };
$('b-clear').onclick = () => { if (!S.stops.length) return; change(() => { S.stops = []; S.end = 'stop'; }); pick(null); toast(multi() ? 'This leg is cleared. Undo brings it back.' : 'Route cleared. Undo brings it back.'); };
const routeName = () => { const a = S.stops[0], b = S.stops.filter(s => !s.via).pop(), t = R ? TI.names(R.fwd)[0] : null; return S.name || (t && t.share > 0.3 ? TRAILS[t.t].n : S.end === 'stop' && b !== a ? a.name + ' to ' + b.name : 'Run from ' + a.name); };
$('b-gpx').onclick = () => {
  if (!R) return toast('Add at least two stops first.');
  const n = routeName(), g = toGpx(n, R.track, S.stops.filter(s => !s.via), timeAt, SIM.start, S.mode === 'ride' ? 'cycling' : 'running'), u = URL.createObjectURL(new Blob([g], { type: 'application/gpx+xml' })), a = document.createElement('a');
  a.href = u; a.download = n.replace(/[^\w -]+/g, '').trim() + ' ' + (R.P.L / 1000).toFixed(1) + 'km.gpx'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
  toast('GPX downloaded. Import it into Garmin Connect as a course.');
};
const pack = (pl = S) => { const g = pinnedLegs(pl); return { s: pl.stops.map(s => [s.lat, s.lon, s.name, +s.via, s.pause]), e: pl.end, m: pl.mode, o: pl.opt, p: pl.pace, ...(g.some(Boolean) ? { g } : {}) }; };
const packAll = () => (multi() ? { D: DAY.date, l: DAY.legs.map((l, i) => ({ ...pack(i === DAY.at ? S : l.plan), t: Math.round(l.start * 10) / 10, u: l.dur })) } : pack());
function unpack(o, S) {
  S.stops = o.s.filter(a => Number.isFinite(a[0]) && Number.isFinite(a[1])).map(a => ({ ...mkStop([a[1], a[0]], String(a[2] || ''), !!a[3]), pause: +a[4] || 0 }));
  S.end = ['stop', 'loop', 'back'].includes(o.e) ? o.e : 'stop'; for (const k in S.opt) if (o.o && k in o.o) S.opt[k] = +o.o[k];
  S.mode = o.m === 'ride' ? 'ride' : 'foot'; if (o.p) loadPace(o.p, S.pace);
  loadPinned(o.g, S); return S;
}
function loadPace(p, d = S.pace) { for (const k of ['base', 'ride', 'time', 'hills', 'light']) if (Number.isFinite(p[k])) d[k] = p[k]; if (p.goal === 'time' || p.goal === 'pace') d.goal = p.goal; if (PLANS[p.plan]) d.plan = p.plan; for (const k in d.params) for (const q in d.params[k]) if (p.params && p.params[k] && Number.isFinite(p.params[k][q])) d.params[k][q] = p.params[k][q]; d.over = {}; for (const k in p.over || {}) if (Number.isFinite(+p.over[k])) d.over[+k] = +p.over[k]; }
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
$('b-share').onclick = async () => {
  if (S.stops.length < 2) return toast('Add at least two stops first.');
  const u = location.href.split('#')[0] + '#r=' + b64(JSON.stringify(packAll()));
  try { await navigator.clipboard.writeText(u); toast(multi() ? 'Link copied. It opens all your legs and their times.' : 'Link copied. It opens this route with your pace plan.'); } catch { history.replaceState(null, '', u); toast('The link is in your address bar, ready to copy.'); }
};
function renderSaved() {
  const a = store.get('saved', []);
  $('saved').innerHTML = a.length ? '<h2>Saved routes</h2><ul>' + a.map((r, i) => `<li><button data-i="${i}">${esc(r.n)}<small>${esc(r.d)}</small></button><button data-x="${i}" aria-label="Delete ${esc(r.n)}">${IC.x}</button></li>`).join('') + '</ul>' : '';
}
$('b-save').onclick = () => { if (!R) return toast('Add at least two stops first.'); const a = store.get('saved', []); a.unshift({ n: routeName(), d: `${S.mode === 'ride' ? 'Cycling, ' : ''}${fmtKm(R.P.L)}, ${hillText(R.P)}`, r: pack() }); store.set('saved', a.slice(0, 60)) ? toast('Route saved on this device.') : toast('This browser is blocking storage, so the route wasn\u2019t saved. Copy the link instead.'); renderSaved(); };
$('saved').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const a = store.get('saved', []); if (b.dataset.x) { a.splice(+b.dataset.x, 1); store.set('saved', a); return renderSaved(); } change(() => unpack(a[+b.dataset.i].r, S)); syncPace(); fit(S.stops.map(s => [s.lon, s.lat])); });

/* ---------- pace panel ---------- */
$('plans').innerHTML = Object.entries(PLANS).map(([k, p]) => `<button data-p="${k}" aria-pressed="false">${p.name}</button>`).join('');
const FIELDS = {
  negative: [['split', 'Second half quicker by (%)', 1, 15]], positive: [['split', 'Second half slower by (%)', 1, 30]],
  progression: [['stages', 'Stages', 2, 10], ['spread', 'First to last (sec per km)', 10, 180]],
  finish: [['km', 'Last kilometres', 1, 20], ['quicker', 'Quicker by (sec per km)', 5, 180]],
  runwalk: [['run', 'Run for (min)', 1, 60], ['walk', 'Walk for (min)', 1, 20], ['walkPace', 'Walking pace', 'pace']],
  intervals: [['warm', 'Warm-up (km)', 0, 10], ['reps', 'Repeats', 1, 30], ['rep', 'Each repeat (m)', 100, 5000], ['quicker', 'Quicker by (sec per km)', 5, 200], ['rec', 'Recovery (m)', 50, 3000], ['slower', 'Recovery slower by (sec per km)', 0, 300]],
};
/* Effort buttons: average paces to start with, and yours once you've edited them */
const EFF_DEFAULTS = { foot: [['Tempo', 330], ['Easy', 390], ['Recovery', 435], ['Brisk walk', 600], ['Walk', 720]], ride: [['Fast', 144], ['Steady', 180], ['Easy', 240]] };
let EFF = copy(EFF_DEFAULTS); { const v = store.get('efforts', null); if (v) for (const m in EFF) EFF[m].forEach((e, i) => { if (v[m] && Number.isFinite(v[m][i])) e[1] = v[m][i]; }); }
const parseSpeed = v => { const n = parseFloat(String(v).replace(',', '.')); return n >= 5 && n <= 50 ? 3600 / n : null; };
function renderEfforts() {
  const m = S.mode, now = baseOf(S), ride = m === 'ride';
  $('efforts').innerHTML = EFF[m].map(([n, s], i) => `<button data-e="${i}" aria-pressed="${S.pace.goal === 'pace' && Math.abs(s - now) < 0.5}">${n}<small>${ride ? +(3600 / s).toFixed(1) + ' km/h' : fmtPace(s)}</small></button>`).join('') + `<button data-e="edit" class="ed" aria-expanded="${!$('eff-edit').hidden}">Edit</button>`;
}
function renderEffEdit() { const ride = S.mode === 'ride'; $('eff-edit').innerHTML = EFF[S.mode].map(([n, s], i) => `<label>${n} (${ride ? 'km/h' : 'min per km'})<input data-e="${i}" inputmode="decimal" value="${ride ? +(3600 / s).toFixed(1) : fmtPace(s)}"></label>`).join('') + '<button data-e="reset">Back to average paces</button>'; }
const setBase = v => { if (S.mode === 'ride') S.pace.ride = v; else S.pace.base = v; };
$('efforts').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.e === 'edit') { $('eff-edit').hidden = !$('eff-edit').hidden; renderEffEdit(); return renderEfforts(); } setBase(EFF[S.mode][+b.dataset.e][1]); S.pace.goal = 'pace'; syncPace(); repace(); });
$('eff-edit').addEventListener('change', e => { const i = e.target.dataset.e, v = S.mode === 'ride' ? parseSpeed(e.target.value) : parsePace(e.target.value); e.target.setAttribute('aria-invalid', v == null); if (v == null) return; const was = EFF[S.mode][+i][1]; EFF[S.mode][+i][1] = v; if (Math.abs(was - baseOf(S)) < 0.5 && S.pace.goal === 'pace') setBase(v); saveEff(); });
$('eff-edit').addEventListener('click', e => { if (e.target.dataset.e === 'reset') { EFF[S.mode] = copy(EFF_DEFAULTS[S.mode]); saveEff(); renderEffEdit(); } });
function saveEff() { store.set('efforts', Object.fromEntries(Object.entries(EFF).map(([m, l]) => [m, l.map(e => e[1])]))); syncPace(); repace(); }
function syncPace() {
  const p = S.pace, ride = S.mode === 'ride'; setSeg('goal', p.goal); $('goal').firstElementChild.textContent = ride ? 'Set a speed' : 'Set a pace'; $('g-pace').hidden = p.goal !== 'pace'; $('g-time').hidden = p.goal !== 'time';
  $('pace').value = ride ? +(3600 / p.ride).toFixed(1) : fmtPace(p.base); $('pace-l').textContent = ride ? 'km/h on the flat' : 'per km on the flat'; $('pace').setAttribute('aria-label', ride ? 'Flat-ground speed in kilometres per hour' : 'Flat-ground pace, minutes and seconds per kilometre');
  $('gtime').value = fmtDur(p.time).replace(/^(\d+:\d\d)$/, '0:$1'); $('gtime-l').textContent = multi() ? 'for this leg' : 'for the whole run'; $('hills').value = p.hills; $('lights').value = p.light; $('strat').hidden = ride; $('pace-').setAttribute('aria-label', ride ? '1 km/h slower' : '5 seconds quicker'); $('pace+').setAttribute('aria-label', ride ? '1 km/h quicker' : '5 seconds slower'); renderEfforts(); if (!$('eff-edit').hidden && !$('eff-edit').contains(document.activeElement)) renderEffEdit();
  $('plans').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === p.plan)); $('plan-n').textContent = PLANS[p.plan].about;
  $('plan-p').innerHTML = (FIELDS[p.plan] || []).map(([k, l, a, b]) => `<label>${l}<input data-k="${k}" inputmode="numeric" ${a === 'pace' ? `data-t="pace" value="${fmtPace(p.params[p.plan][k])}"` : `data-lo="${a}" data-hi="${b}" value="${p.params[p.plan][k]}"`}></label>`).join('');
  const w = S.when, l = curLeg(); if (multi()) { $('when').value = 'leave'; $('date').hidden = true; $('time').hidden = false; $('time').value = isoTime(legMs(l.start)); }
  else { $('when').value = w.mode; $('date').hidden = $('time').hidden = w.mode === 'now'; $('date').value = w.date; $('time').value = w.time; }
  wantLabel();
}
seg('goal', v => { S.pace.goal = v; if (v === 'time' && SIM) S.pace.time = Math.round(SIM.est / 60) * 60; S.pace.over = {}; syncPace(); repace(); });
const bump = d => { if (S.mode === 'ride') S.pace.ride = 3600 / clamp(Math.round(3600 / S.pace.ride) + d / 5, 8, 45); else S.pace.base = clamp(Math.round(S.pace.base / 5) * 5 + d, 150, 1200); $('pace').removeAttribute('aria-invalid'); syncPace(); repace(); };
$('pace-').onclick = () => bump(-5); $('pace+').onclick = () => bump(5);
const field = (el, parse, ok) => el.addEventListener('change', () => { const v = parse(el.value); el.setAttribute('aria-invalid', v == null); if (v != null) { ok(v); syncPace(); repace(); } });
field($('pace'), v => (S.mode === 'ride' ? parseSpeed(v) : parsePace(v)), setBase); field($('gtime'), parseDur, v => { S.pace.time = v; });
$('plans').addEventListener('click', e => { const k = e.target.dataset.p; if (k) { S.pace.plan = k; S.pace.over = {}; syncPace(); repace(); } });
$('plan-p').addEventListener('change', e => { const i = e.target, k = i.dataset.k, v = i.dataset.t ? parsePace(i.value) : Number(i.value); const ok = v != null && Number.isFinite(v) && (i.dataset.t || (v >= +i.dataset.lo && v <= +i.dataset.hi)); i.setAttribute('aria-invalid', !ok); if (ok) { S.pace.params[S.pace.plan][k] = v; repace(); } });
$('hills').onchange = e => { S.pace.hills = +e.target.value; repace(); }; $('lights').onchange = e => { S.pace.light = +e.target.value; repace(); };
/* With several legs, these set when this one leaves */
function legWhen(mode, time) {
  const l = curLeg(), m = /^(\d\d):(\d\d)/.exec(time || ''), day = Math.floor(l.start / 1440) * 1440, at = mode === 'now' ? Math.floor(toMin(Date.now())) : m ? day + +m[1] * 60 + +m[2] - (mode === 'arrive' ? lenOf(l) : 0) : null;
  if (at == null) return; if (Math.abs(at - l.start) > 2880) return toast('This plan is for another day. Change the date in the Day tab first.'); dayChange(() => moveLeg(DAY.at, at));
}
$('when').onchange = e => {
  const w = S.when, v = e.target.value; if (multi()) { if (v === 'now') legWhen('now'); else { $('time').value = isoTime(legMs(v === 'arrive' ? endMin(curLeg()) : curLeg().start)); $('time').dataset.m = v; } return; }
  w.mode = v; const d = new Date(Date.now() + 3600e3); if (!w.date || new Date(w.date + 'T23:59') < Date.now()) w.date = isoDay(d); if (!w.time) w.time = pad2(d.getHours()) + ':00'; syncPace(); repace();
};
$('date').onchange = e => { S.when.date = e.target.value; repace(); }; $('time').onchange = e => { if (multi()) { const m = $('time').dataset.m; $('time').dataset.m = ''; return legWhen(m || 'leave', e.target.value); } S.when.time = e.target.value; repace(); };
function renderPace() {
  const p = S.pace, n = $('pace-n'), ride = S.mode === 'ride';
  if (!R) { n.textContent = `Plan a route to see times. Your ${ride ? 'speed' : 'pace'} is used for every suggested course too.`; $('splits').innerHTML = ''; $('split-n').textContent = 'Splits show up once there\u2019s a route.'; return; }
  const avg = (SIM.moving / R.P.L) * 1000, flat = simulate(R.P, pacerOf(S, SIM.base, R.P.L), { hills: 0, ride }).moving, cost = SIM.moving - flat, leg = curLeg();
  n.textContent = (SIM.miss ? 'That finish time isn\u2019t possible with these stops and this strategy.' : (p.goal === 'time' ? `Needs ${rate(SIM.base)} on the flat. ` : '') + `Works out to ${rate(avg)} on the ground` + (p.hills && Math.abs(cost) >= 10 ? `, with hills ${cost > 0 ? 'adding' : 'saving'} ${fmtDur(Math.abs(cost))}.` : '.')) + (leg && leg.dur != null ? ` In the Day tab you set this leg to take ${mins(leg.dur)}, so that\u2019s used for arrival times.` : '');
  const step = ride ? (R.P.L > 40000 ? 5000 : 2000) : 1000, rows = kmSplits(R.P, SIM, step), lo = Math.min(...rows.map(r => r.pace)), hi = Math.max(...rows.map(r => r.pace));
  $('split-h').textContent = ride ? `Every ${step / 1000} km` : 'Kilometre splits';
  $('split-n').textContent = ride ? '' : Object.keys(p.over).length ? 'Kilometres you\u2019ve set yourself are outlined. Clear one to go back to the strategy.' : 'Type a flat-ground pace into any kilometre to set it yourself.';
  $('splits').innerHTML = `<table><thead><tr><th>km</th>${ride ? '' : '<th>Flat pace</th>'}<th class="bar">${ride ? 'Speed' : 'Actual'}</th><th></th><th>Rise</th><th>Clock</th></tr></thead><tbody>${rows.map(r => {
    const f = ride ? 0 : p.over[r.km] ?? flatPace(r), v = ride ? hi + lo - r.pace : r.pace; return `<tr><td>${((r.km * 1000 + r.len) / 1000).toFixed(r.len > step - 5 ? 0 : 1)}</td>${ride ? '' : `<td><input data-km="${r.km}" class="${r.km in p.over ? 'set' : ''}" value="${fmtPace(f)}" inputmode="numeric" aria-label="Flat pace for kilometre ${r.km + 1}"></td>`}<td class="bar"><i style="width:${Math.round(35 + (65 * (v - lo)) / (hi - lo || 1))}%"></i></td><td>${ride ? (3600 / r.pace).toFixed(1) : fmtPace(r.pace)}</td><td>${r.rise > 0.5 ? '+' : ''}${Math.round(r.rise)}</td><td>${clock(SIM.start + r.end * 1000)}</td></tr>`; }).join('')}</tbody></table>`;
}
function flatPace(r) { const pc = pacerOf(S, SIM.base, R.P.L, {}); let s = 0, n = 0; for (let d = r.km * 1000 + 10; d < r.km * 1000 + r.len; d += 20) { s += pc(d, timeAt(d)); n++; } return s / (n || 1); }
$('splits').addEventListener('change', e => { const k = e.target.dataset.km; if (k == null) return; const v = parsePace(e.target.value); if (v == null && e.target.value.trim()) return e.target.setAttribute('aria-invalid', true); if (v == null) delete S.pace.over[k]; else S.pace.over[k] = v; const y = $('body').scrollTop; repace(); $('body').scrollTop = y; });

/* ---------- suggested courses ---------- */
let ideas = [], ideaBusy = false, ideaN = 0, ideaFrom = null, spin = 0;
const wantM = () => +$('want').value * 1000;
function wantLabel() { const m = wantM(); $('want-v').textContent = m / 1000; const t = Math.round((baseOf(S) * m) / 60000), h = Math.floor(t / 60); $('want-t').textContent = `about ${h ? h + ' h ' : ''}${t % 60 || !h ? (t % 60) + ' min' : ''}`.trim(); }
$('want').addEventListener('input', wantLabel); $('want').addEventListener('change', () => store.set('want', +$('want').value));
let shape = 'any'; seg('shape', v => (shape = v)); $('from').onchange = () => (ideaFrom = null);
async function ideaStart() {
  if (ideaFrom) return ideaFrom;
  const f = $('from').value;
  if (f === 'start' && S.stops[0]) return { p: [S.stops[0].lon, S.stops[0].lat], n: S.stops[0].name };
  if (f === 'me') { const p = await locate(); if (inArea(p)) return { p, n: 'My location' }; if (p) toast('You\u2019re outside Melbourne, so these start from the middle of the map.', 6000); else toast('Your location isn\u2019t available, so these start from the middle of the map.', 6000); }
  return { p: midMap(), n: 'Middle of the map', soft: true };
}
/* The jobs to try, best guesses first. Each returns a finished course or null. */
function ideaJobs(s, L) {
  const out = [], loops = [], laps = [];
  if (shape !== 'loop') {
    const near = [];
    TRAILS.forEach(t => { if (t.loop) return; t.lines.forEach(l => { const q = nearestOnLine(l, s.p), reach = q.d * 1.3; if (reach > L * 0.3) return; for (const dir of [1, -1]) { const z = alongLine(l, q.i, dir, L / 2 - reach); if (z) near.push({ t, l, q, dir, z, reach }); } }); });
    near.sort((a, b) => a.reach - b.reach); const per = {};
    for (const c of near.filter(c => (per[c.t.i] = (per[c.t.i] || 0) + 1) <= 2).slice(spin * 3, spin * 3 + 3)) out.push(() => outBack(s, L, c));
    for (let a = 0; a < 360 && out.length < (shape === 'back' ? 6 : 4); a += 45) { const p = farPoint(s.p, L, a * 3 + 10 + spin * 25); if (p) out.push(() => outFar(s, L, p)); }
  }
  if (shape !== 'back') {
    TRAILS.filter(t => t.loop).forEach(t => { const q = nearestOnLine(t.lines[0], s.p), lap = t.km * 1000, n = Math.round((L - 2.6 * q.d) / lap); if (n >= 1 && n <= 5 && q.d * 2.6 < L * 0.7 && Math.abs(2.6 * q.d + n * lap - L) < L * 0.15) laps.push(() => lapRun(s, t, n)); });
    const b0 = (spin * 37 + 20) % 360; for (const a of [0, 180, 90, 270]) loops.push(() => loopRun(s, L, b0 + a, (a / 90 + spin) % 2 === 0));
  }
  const jobs = []; if (!spin) jobs.push(...laps.slice(0, 1)); for (let i = 0; i < 6; i++) { if (out[i]) jobs.push(out[i]); if (loops[i]) jobs.push(loops[i]); } return jobs.slice(0, 5);
}
const dense = (l, a, b, step) => { const out = []; for (let d = step; ; d += step) { const p = alongLine(l, a, b, d); if (!p) break; out.push(p); } return out; };
async function outBack(s, L, c, live = ideaLive()) {
  const along = L / 2 - c.reach, mids = dense(c.l, c.q.i, c.dir, Math.max(1500, along / 5)).filter((_, i, a) => (i + 1) * Math.max(1500, along / 5) < along - 600 && i < 5);
  const far = alongLine(c.l, c.q.i, c.dir, along * 1.06 + 700) || c.z, pts = [s.p, ...(c.q.d > 150 ? [c.q.p] : []), ...mids, far];
  let t = despur(await fetchTrack(pts, live)); const got = trackLen(t); if (got < L * 0.44) return null; if (got > L / 2) t = trimTrack(t, L / 2);
  return { kind: 'back', fwd: t, name: `Out and back on ${c.t.n}` };
}
/* A turnaround roughly half the distance away on this bearing, on a trail if there's one around */
function farPoint(p, L, bearing) { const q = offset(p, L / 2 / 1.12, bearing), n = TI.nearest(q, clamp(L * 0.09, 400, 3500)); return n ? n.p : inBay(q) || !inArea(q) ? null : q; }
async function outFar(s, L, p, live = ideaLive()) {
  let t = despur(await fetchTrack([s.p, p], live)); const got = trackLen(t); if (got < L * 0.44) return null; if (got > L / 2) t = trimTrack(t, L / 2);
  const nm = TI.names(t).filter(x => x.share > 0.15).slice(0, 2).map(x => TRAILS[x.t].n); return { kind: 'back', fwd: t, name: nm.length ? 'Out and back via ' + nm.join(' and ') : null };
}
async function loopRun(s, L, bearing, cw, live = ideaLive()) {
  let k = 1, best = null;
  for (let i = 0, miss = 0; i < 3; i++) {
    const v = loopVias(s.p, L * k, bearing + miss * 17, cw, TI); if (v.length < 2) break;
    let t; try { t = despur(await fetchTrack([s.p, ...v, s.p], live, true)); } catch (e) { if (e.noPath && miss++ < 2) { k *= 1.04; i--; continue; } if (e.noPath) break; throw e; }
    const len = trackLen(t);
    if (!best || Math.abs(len - L) < Math.abs(best.len - L)) best = { kind: 'loop', fwd: t, len };
    if (Math.abs(len / L - 1) < (brMs > 4000 ? 0.13 : 0.08)) break; k = clamp(k * (L / len), 0.3, 2.2);
  }
  return best && Math.abs(best.len / L - 1) < 0.14 ? best : null;
}
async function lapRun(s, t, n, live = ideaLive()) {
  const l = t.lines[0], q = nearestOnLine(l, s.p), i0 = Math.round(q.i) % (l.length - 1), ring = [...l.slice(i0, -1), ...l.slice(0, i0 + 1)], step = Math.max(1, Math.floor(ring.length / 5));
  const lap = despur(await fetchTrack([ring[0], ...ring.filter((_, i) => i && i % step === 0 && i < ring.length - 2), ring[0]], live)), to = dist(s.p, ring[0]) > 60 ? despur(await fetchTrack([s.p, ring[0]], live)) : null;
  const tr = joinTracks([to, ...Array(n).fill(lap), to && reverseTrack(to)].filter(Boolean)).track; return { kind: 'loop', laps: n, fwd: tr, name: `${n === 1 ? 'A lap' : n + ' laps'} of ${t.n.replace(/^The /, 'the ')}` };
}
/* Anything the person does to the route comes before looking for more courses */
function stopIdeas() { if (!ideaBusy) return; ideaBusy = false; ideaN++; $('b-ideas').disabled = false; $('b-more').hidden = !ideas.length; $('idea-n').textContent = ideas.length ? `Stopped with ${ideas.length} found.` : ''; $('busy').hidden = true; }
const ideaLive = () => { const n = ideaN; return () => n === ideaN; };
const compass = b => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((((b % 360) + 360) % 360) / 45) % 8];
function finishIdea(c, s, L) {
  const track = c.kind === 'back' ? joinTracks([c.fwd, reverseTrack(c.fwd)]).track : c.fwd, P = profile(track), mx = mix(track), rep = c.kind === 'loop' && !c.laps ? repeatShare(track) : 0;
  if (rep > 0.45 || Math.abs(P.L / L - 1) > 0.15) return null;
  const on = TI.names(c.fwd), named = on.reduce((a, x) => a + x.share, 0), nm = on.filter(x => x.share > 0.12), unsure = mx.cls[4] / mx.L > 0.5; let far = 0, fp = s.p; for (const p of c.fwd.pts) { const d = dist(p, s.p); if (d > far) { far = d; fp = p; } }
  const dir = compass((Math.atan2((fp[0] - s.p[0]) * Math.cos(s.p[1] * RAD), fp[1] - s.p[1]) * 180) / Math.PI);
  if (!c.name) c.name = c.kind === 'back' ? `Out and back to the ${dir}` : nm.length > 1 ? `${TRAILS[nm[0].t].n} and ${TRAILS[nm[1].t].n} loop` : nm.length ? `${TRAILS[nm[0].t].n} loop` : `Loop to the ${dir}`;
  const good = unsure ? named * 0.9 : (mx.cls[0] + 0.45 * mx.cls[1] + 0.4 * mx.cls[2]) / mx.L, bad = mx.cls[3] / mx.L;
  return { ...c, track, P, mx, dir, unsure, named, start: s, score: good * 100 - bad * 90 - (Math.abs(P.L / L - 1)) * 130 - rep * 70 - mx.lights * 0.6 - (P.up / (P.L / 1000)) * (S.opt.flat ? 1.5 : 0.25) };
}
async function findIdeas(more) {
  const n = ++ideaN, L = wantM(); ideaBusy = true; if (!more) { spin = 0; ideas = []; } else spin++;
  $('ideas').innerHTML = ideas.length ? $('ideas').innerHTML : ''; $('b-more').hidden = true; $('b-ideas').disabled = true; $('idea-n').textContent = 'Finding your start point\u2026'; detent('mid'); if (!more) setTimeout(() => ($('body').scrollTop = $('b-ideas').offsetTop - $('body').offsetTop), 320);
  const s = await ideaStart(); if (n !== ideaN) return; $('from').title = s.n;
  go(s.p, clamp(14.6 - Math.log2(L / 3000), 9.5, 14.5));
  const jobs = ideaJobs(s, L); let fails = 0;
  for (let i = 0; i < jobs.length; i++) {
    $('idea-n').textContent = `Checking real paths: course ${i + 1} of ${jobs.length}\u2026${brMs > 4000 ? ' The routing service is slow right now.' : ''}`; $('busy').hidden = false;
    try { const c = await jobs[i](); if (n !== ideaN) return; const f = c && finishIdea(c, s, L); if (f && !ideas.some(x => similar(x, f))) { ideas.push(f); ideas.sort((a, b) => b.score - a.score); renderIdeas(); if (ideas.length === 1) preview(0); } }
    catch (e) { if (e instanceof Stale || n !== ideaN) return; fails++; }
  }
  ideaBusy = false; $('busy').hidden = true; $('b-ideas').disabled = false; $('b-more').hidden = !ideas.length;
  $('idea-n').textContent = ideas.length ? `${ideas.length} course${ideas.length > 1 ? 's' : ''} from ${s.n === 'My location' ? 'your location' : s.n.charAt(0).toLowerCase() === 'm' ? 'the middle of the map' : s.n}, best for ${S.mode === 'ride' ? 'cycling' : 'running'} first.` : fails ? 'The routing service isn\u2019t answering. Wait a minute and try again.' : 'Nothing close to that distance from here. Try another distance or shape.';
}
function similar(a, b) { if (Math.abs(a.P.L - b.P.L) > 1500) return false; let k = 0, n = 0; for (let i = 0; i <= b.P.n; i += 12) { n++; const p = [b.P.lon[i], b.P.lat[i]]; for (let j = 0; j <= a.P.n; j += 4) if (dist(p, [a.P.lon[j], a.P.lat[j]]) < 60) { k++; break; } } return k / n > 0.85; }
function thumb(t) {
  const st = Math.max(1, Math.floor(t.pts.length / 160)), p = t.pts.filter((_, i) => i % st === 0 || i === t.pts.length - 1), k = Math.cos(p[0][1] * RAD), xs = p.map(q => q[0] * k), ys = p.map(q => -q[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, z = 66 / Math.max(w, h, 1e-9);
  const q = p.map((_, i) => ((xs[i] - x0) * z + 39 - (w * z) / 2).toFixed(1) + ' ' + ((ys[i] - y0) * z + 39 - (h * z) / 2).toFixed(1)); return `<svg viewBox="0 0 78 78" aria-hidden="true"><path d="M${q.join('L')}" style="stroke:var(--c0)"/><circle cx="${q[0].split(' ')[0]}" cy="${q[0].split(' ')[1]}" r="4" style="fill:var(--ink);stroke:var(--bg);stroke-width:2"/></svg>`;
}
let shown = -1;
function ideaTime(c) { const p = S.pace; return simulate(c.P, pacerOf(S, baseOf(S), c.P.L, {}), { ride: S.mode === 'ride', hills: p.hills, lights: c.mx.lightsAt, lightWait: p.light }).total; }
function renderIdeas() {
  $('ideas').innerHTML = ideas.map((c, i) => `<article data-i="${i}" class="${c === shownIdea ? 'on' : ''}">${thumb(c.fwd)}<div><h3>${esc(c.name)}</h3><p>${fmtKm(c.P.L)}, ${fmtDur(ideaTime(c))}, ${hillText(c.P)}, heads ${c.dir}</p>
    <div class="strip" title="${c.mx.cls.map((m, k) => (m ? CLASS_NAMES[k] + ' ' + Math.round((100 * m) / c.mx.L) + '%' : '')).filter(Boolean).join(', ')}">${c.mx.cls.map((m, k) => (m / c.mx.L > 0.01 ? `<i style="--c:var(--c${k});flex:${m.toFixed(0)}"></i>` : '')).join('')}</div>
    <p>${c.unsure ? `About ${Math.round(100 * c.named)}% on named trails. Path types aren\u2019t loaded` : `${Math.round((100 * c.mx.cls[0]) / c.mx.L)}% trail or park path`}${c.mx.cls[3] / c.mx.L > 0.02 ? `, ${Math.round((100 * c.mx.cls[3]) / c.mx.L)}% main road` : ''}${c.mx.lights ? `, ${c.mx.lights} traffic light${c.mx.lights > 1 ? 's' : ''}` : ''}</p>
    <div class="bt"><button data-k="see">Show on map</button><button data-k="use" class="use">Use this course</button></div></div></article>`).join('');
}
let shownIdea = null;
function preview(i) { shownIdea = ideas[i]; pick('alt', ideas[i].fwd.pts); fit(ideas[i].fwd.pts); renderIdeas(); }
$('ideas').addEventListener('click', e => { const a = e.target.closest('article'); if (!a) return; const i = +a.dataset.i; if (e.target.dataset.k === 'use') useIdea(ideas[i]); else preview(i); });
$('b-ideas').onclick = () => { ideaFrom = $('from').value === 'me' && ideaFrom ? ideaFrom : null; findIdeas(); }; $('b-more').onclick = () => findIdeas(true);
/* Turn a finished course into an editable route: a few shaping points, with the paths between them already known */
function useIdea(c) {
  fresh();
  const t = c.fwd, cum = cumDist(t.pts), L = cum[cum.length - 1], n = clamp(Math.round(L / 2500), 2, c.laps ? 24 : 9), at = [0];
  for (let k = 1; k < n; k++) { const i = cum.findIndex(d => d >= (L * k) / n); if (i > at[at.length - 1] && i < t.pts.length - 1) at.push(i); }
  at.push(t.pts.length - 1);
  change(() => {
    S.end = c.kind === 'back' ? 'back' : 'loop';
    S.stops = at.map((i, k) => mkStop(t.pts[i], k ? (c.kind === 'back' && k === at.length - 1 ? 'Turnaround' : 'Shaping point') : c.start.n, k > 0 && !(c.kind === 'back' && k === at.length - 1)));
    if (c.kind === 'loop') S.stops.pop();
    S.stops.forEach((s, k) => { const nx = S.stops[k + 1] || (S.end === 'loop' ? S.stops[0] : null); if (nx) { const q = legKey([[s.lon, s.lat], [nx.lon, nx.lat]]), g = sliceTrack(t, at[k], at[k + 1]); legs.set(q, g); pinned.set(q, packTrack(g)); } });
  });
  if (c.start.soft || c.start.n === 'the spot you tapped') nameStop(S.stops[0].id);
  pick(null); shownIdea = null; tab('route'); detent('mid'); fit(t.pts); toast('Course loaded. Hold the line to reshape it.');
}

/* ---------- trails, parkruns and tracks ---------- */
let kind = 'trails'; seg('kind', v => { kind = v; renderPlaces(); }); $('pq').addEventListener('input', () => renderPlaces());
const away = d => (d < 950 ? Math.round(d / 50) * 50 + ' m' : (d / 1000).toFixed(d < 9950 ? 1 : 0) + ' km') + ' away';
function renderPlaces() {
  const r = ref(), t = $('pq').value.trim().toLowerCase(), f = x => !t || (x.n + ' ' + (x.at || '')).toLowerCase().includes(t);
  const L = kind === 'trails' ? TRAILS.filter(f).map(x => ({ x, d: Math.min(...x.lines.map(l => nearestOnLine(l, r).d)) })) : (kind === 'parkrun' ? PARKRUNS : TRACKS).filter(f).map(x => ({ x, d: dist(x.p, r) }));
  L.sort((a, b) => a.d - b.d);
  $('place-n').textContent = kind === 'trails' ? `${L.length === 1 ? '1 trail' : L.length + ' trails and loops'}, closest first${me ? '' : ' to ' + (S.stops[0] ? 'your start' : 'the map centre')}.` : kind === 'parkrun' ? `${L.length} parkruns, closest first. 5 km events start at 8 am on Saturdays, juniors run 2 km on Sundays. Check the event page for cancellations.` : `${L.length} athletics tracks, closest first. Some are locked outside club hours.`;
  $('places').innerHTML = L.map(({ x, d }) => {
    const k = kind === 'trails' ? x.i : (kind === 'parkrun' ? PARKRUNS : TRACKS).indexOf(x);
    const b = kind === 'trails' ? (x.loop ? '<button data-k="see">Show on map</button><button data-k="lap">Run a lap</button>' : `<button data-k="see">Show on map</button><button data-k="end">${S.mode === 'ride' ? 'Ride' : 'Run'} end to end</button>`) : kind === 'parkrun' ? `<button data-k="see">Show on map</button>${x.junior ? '' : `<button data-k="pk">${S.mode === 'ride' ? 'Ride' : 'Run'} there for 8 am</button>`}<a href="https://www.parkrun.com.au/${x.slug}/" target="_blank" rel="noopener">Event page</a>` : `<button data-k="see">Show on map</button><button data-k="to">${S.mode === 'ride' ? 'Ride' : 'Run'} there</button>`;
    return `<li data-i="${k}"><div class="t"><b>${esc(x.n)}</b><span>${away(d)}</span></div><p>${esc(kind === 'trails' ? x.km + ' km' + (x.about ? '. ' + x.about : '') : x.at)}</p><div class="bt">${b}</div></li>`;
  }).join('');
}
async function startHere() { if (S.stops.length) return S.stops[0]; const p = await locate(); if (!inArea(p)) return null; return mkStop(p, 'My location'); }
$('places').addEventListener('click', async e => {
  const k = e.target.dataset.k, li = e.target.closest('li'); if (!k) return; const i = +li.dataset.i, T = kind === 'trails' ? TRAILS[i] : null, P = T ? null : (kind === 'parkrun' ? PARKRUNS : TRACKS)[i];
  if (k === 'see') { detent('mid'); if (T) { pick('pick', T.lines); fit(T.lines.flat()); } else { if (map) { go(P.p, 14.5); if (popup) popup.remove(); card(P.p, P.n, P.at, P); } } }
  if (k === 'lap' || k === 'end') {
    fresh();
    const l = T.lines.reduce((a, b) => (b.length > a.length ? b : a)), len = l.reduce((s, p, j) => (j ? s + dist(l[j - 1], p) : 0), 0), st = k === 'lap' ? len / 6 : Math.max(1500, len / 14), mids = dense(l, 0, 1, st).slice(0, k === 'lap' ? 5 : 14).filter((p, j) => (j + 1) * st < len - 400);
    change(() => { S.end = k === 'lap' ? 'loop' : 'stop'; S.stops = [mkStop(l[0], T.n), ...mids.map(p => mkStop(p, 'Shaping point', true)), ...(k === 'end' ? [mkStop(l[l.length - 1], 'End of ' + T.n)] : [])]; }); pick(null); tab('route'); fit(l);
  }
  if (k === 'pk' || k === 'to') {
    const s = await startHere(); if (!s) return toast('Set a start first: tap the map or allow your location.', 5000);
    fresh(); change(() => { S.stops = [s, mkStop(P.p, P.n + (kind === 'parkrun' ? ' parkrun' : ''))]; S.end = 'stop'; });
    if (k === 'pk') { const d = new Date(); let add = (6 - d.getDay() + 7) % 7; if (!add && d.getHours() >= 7) add = 7; d.setDate(d.getDate() + add); if (multi()) { if (!DAY.at) DAY.date = isoDay(d); legArrive = 470; } else S.when = { mode: 'arrive', date: isoDay(d), time: '07:50' }; syncPace(); toast(`Set to arrive by 7:50 am on ${dayFmt.format(d)}, 10 minutes before the start.`, 6000); }
    tab('route'); fit(S.stops.map(s => [s.lon, s.lat]));
  }
});

/* ---------- panel ---------- */
function tab(k) {
  for (const n of ['route', 'pace', 'day', 'ideas', 'places']) { $('p-' + n).hidden = n !== k; $('t-' + n).setAttribute('aria-selected', n === k); $('t-' + n).tabIndex = n === k ? 0 : -1; }
  $('body').scrollTop = 0; if (k === 'route') drawChart(); if (k === 'places') renderPlaces(); if (k === 'day') { renderDay(); renderDays(); } if (k === 'pace') syncPace(); if (k === 'ideas') { wantLabel(); if (!S.stops.length && $('from').value === 'start') $('from').value = 'me'; }
  if (detent.at === 'low') detent('mid');
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) tab(b.id.slice(2)); });
$('tabs').addEventListener('keydown', e => { const a = [...$('tabs').children], i = a.indexOf(document.activeElement), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d && i >= 0) { const b = a[(i + d + a.length) % a.length]; b.focus(); tab(b.id.slice(2)); } });
const HTS = { low: () => 24 + $('head').offsetHeight + 46, mid: () => innerHeight * 0.52, full: () => innerHeight * 0.92 };
function detent(k) { detent.at = k; $('sheet').style.setProperty('--h', Math.round(HTS[k]()) + 'px'); }
function sheetDrag(el) {
  el.addEventListener('pointerdown', e => {
    if (innerWidth >= 860 || e.target.closest('#legs')) return; const y0 = e.clientY, h0 = $('sheet').offsetHeight; let moved = false; el.setPointerCapture(e.pointerId); $('sheet').classList.add('drag');
    const mv = ev => { if (Math.abs(ev.clientY - y0) > 5) moved = true; if (moved) $('sheet').style.setProperty('--h', clamp(h0 + y0 - ev.clientY, HTS.low(), HTS.full()) + 'px'); };
    const up = ev => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); $('sheet').classList.remove('drag');
      if (!moved) return detent(detent.at === 'mid' ? 'low' : 'mid'); const v = h0 + y0 - ev.clientY, bias = v > h0 ? 40 : -40; detent(Object.keys(HTS).reduce((a, b) => (Math.abs(HTS[b]() - v - bias) < Math.abs(HTS[a]() - v - bias) ? b : a))); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}
sheetDrag($('grip')); sheetDrag($('head')); addEventListener('resize', () => detent(detent.at));
$('grip').addEventListener('keydown', e => { const o = ['low', 'mid', 'full'], i = o.indexOf(detent.at); if (e.key === 'ArrowUp') detent(o[Math.min(2, i + 1)]); if (e.key === 'ArrowDown') detent(o[Math.max(0, i - 1)]); });

/* ---------- start ---------- */
(async () => {
  const m = /^#r=([\w-]+)$/.exec(location.hash), day = store.get('day', null), old = day ? null : store.get('plan', null); let shared = false;
  if (old) { try { if (old.pace) loadPace(old.pace); if (old.when) Object.assign(S.when, old.when); if (S.when.mode !== 'now' && new Date(S.when.date + 'T' + S.when.time) < Date.now()) S.when.mode = 'now'; } catch { /* start fresh */ } }
  if (day) try { loadDay(day); if (!multi() && S.when.mode !== 'now' && new Date(S.when.date + 'T' + S.when.time) < Date.now()) S.when.mode = 'now'; } catch { DAY.legs = []; }
  if (m) try { openPacked(JSON.parse(unb64(m[1]))); shared = true; history.replaceState(null, '', location.pathname + location.search); } catch { toast('That shared link is damaged, so nothing was loaded.', 6000); }
  if (!shared && old && Array.isArray(old.stops)) { S.stops = old.stops.map(s => ({ ...s, id: uid++ })); S.end = old.end || 'stop'; Object.assign(S.opt, old.opt); try { loadPinned(old.legs); } catch { /* those legs get routed again */ } }
  if (!DAY.legs.length) { DAY.legs = [newLeg(planOf(), toMin(Date.now()))]; DAY.at = 0; }
  $('want').value = store.get('want', 10);
  detent('mid'); syncOptions(); syncPace(); wantLabel(); renderSaved(); renderStops(); save(); show();
  renderLegs(); await initMap(); route(); refreshLegs();
  try { const q = await navigator.permissions.query({ name: 'geolocation' }); if (q.state === 'granted') { const p = await locate(); if (p && !S.stops.length && map && inArea(p)) go(p, 13.5, 0); } } catch { /* ask only when needed */ }
  setInterval(() => { if (R && !multi() && S.when.mode === 'now' && !(cal && cal.drag) && document.visibilityState === 'visible' && !document.activeElement.closest('#splits')) { runSim(); noteLeg(); stats(); stopMeta(); drawTimes(); renderDay(); } }, 30000);
})();
