/* ================= app ================= */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('rp.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('rp.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const clockFmt = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
const clock = ms => clockFmt.format(ms + 30000).replace(' ', '\u00a0').toLowerCase();
const clockDay = ms => clock(ms) + (new Date(ms).toDateString() === new Date().toDateString() ? '' : ' ' + dayFmt.format(ms));
const isoDay = d => { d = new Date(d); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
const isoTime = d => { d = new Date(d); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const hillText = P => `\u2191${Math.round(P.up)} \u2193${Math.round(P.down)} m`;
const CLASS_NAMES = ['Trail or park', 'Footpath', 'Quiet street', 'Main road', 'Not known'];
const CITY = [144.9672, -37.8183];
const BOX = { w: 144.2, e: 146.0, s: -38.65, n: -37.2 };

const TRAILS = TRAIL_DATA.map((t, i) => ({ ...t, i, lines: t.e.map(decodeLine) }));
const PARKRUNS = PARKRUN_DATA.map(p => ({ n: p[0], slug: p[1], at: p[2], junior: p[3] === 2, p: [p[5], p[4]] }));
const TRACKS = TRACK_DATA.map(t => ({ n: t[0], at: t[1], p: [t[3], t[2]] }));
const TI = trailIndex(TRAILS);

/* ---------- state ---------- */
const S = {
  stops: [], end: 'stop', mode: 'foot', opt: { main: 1, scenic: 1, flat: 0, lit: 0, nosteps: 1, surf: 0 },
  pace: { goal: 'pace', base: 390, ride: 180, time: 3600, plan: 'even', params: structuredClone(PLAN_DEFAULTS), over: {}, hills: 1, light: 0 },
  when: { mode: 'now', date: '', time: '' },
};
let R = null, SIM = null, uid = 1, me = null, watchId = null, hoverD = null, openStop = null;
const undo = [], redo = [];
function keep() { undo.push(snap()); if (undo.length > 60) undo.shift(); redo.length = 0; }
function change(fn) { stopIdeas(); keep(); const was = endsOf(S); fn(); S.pace.over = {}; relink(was); after(); }
/* A new course starts from your pace again, not the last route's finish time */
function fresh() { if (S.pace.goal === 'time') { S.pace.goal = 'pace'; syncPace(); } }
function after() { save(); syncOptions(); renderStops(); route(); }
function save() { saveDay(); $('b-undo').disabled = !undo.length; $('b-redo').disabled = !redo.length; }
$('b-undo').onclick = () => { if (undo.length) { redo.push(snap()); restore(undo.pop()); after(); } };
$('b-redo').onclick = () => { if (redo.length) { undo.push(snap()); restore(redo.pop()); after(); } };
const mkStop = (p, name, via = false) => ({ id: uid++, lon: +p[0].toFixed(6), lat: +p[1].toFixed(6), name: name || 'Point on the map', via, pause: 0 });

let toastT = 0;
function toast(msg, ms = 3800) { $('toast').innerHTML = `<div>${esc(msg)}</div>`; clearTimeout(toastT); toastT = setTimeout(() => ($('toast').innerHTML = ''), ms); }

/* ---------- routing ----------
   BRouter kills requests that arrive in parallel, so everything goes through one queue. */
const PROFILE = `---context:global
assign avoid_main = true
assign prefer_lit = false
assign scenic = true
assign avoid_steps = true
assign surface_pref = 0
assign avoid_hills = false
assign validForFoot = true
assign processUnusedTags = true
assign turnInstructionMode = 0
assign downhillcost = if avoid_hills then 40 else 0
assign downhillcutoff = 3
assign uphillcost = if avoid_hills then 140 else 30
assign uphillcutoff = 1.5
assign elevationpenaltybuffer = 5
assign elevationmaxbuffer = 10
assign elevationbufferreduce = 0
assign pass1coefficient = 1.5
assign pass2coefficient = 0
---context:way
assign turncost = 6
assign initialcost = 0
assign defaultaccess = switch access= not motorroad=yes switch or access=private access=no false true
assign footaccess = switch foot= defaultaccess switch or foot=private foot=no false true
assign unpaved = or surface=gravel or surface=fine_gravel or surface=dirt or surface=ground or surface=grass or surface=unpaved surface=compacted
assign classcost = switch highway=footway switch footway=sidewalk 1.5 1.05 switch or highway=path highway=track 1.0 switch highway=cycleway 1.05 switch highway=pedestrian 1.1 switch highway=bridleway 1.2 switch highway=living_street 1.25 switch highway=residential 1.5 switch highway=service switch service=driveway 3 switch service=parking_aisle 3 1.7 switch highway=unclassified 1.7 switch highway=road 1.8 switch or highway=tertiary highway=tertiary_link if avoid_main then 2.3 else 1.6 switch or highway=secondary highway=secondary_link if avoid_main then 3.4 else 1.8 switch or highway=primary highway=primary_link if avoid_main then 4.5 else 2 switch or highway=trunk highway=trunk_link 6 3
assign noise = if not avoid_main then 0 else switch estimated_noise_class= 0 switch estimated_noise_class=1 0.05 switch estimated_noise_class=2 0.1 switch estimated_noise_class=3 0.25 switch estimated_noise_class=4 0.45 switch estimated_noise_class=5 0.7 1
assign green = if not scenic then 0 else min ( switch estimated_river_class= 0.3 switch or estimated_river_class=1 estimated_river_class=2 0.15 0 ) ( switch estimated_forest_class= 0.3 switch or estimated_forest_class=1 estimated_forest_class=2 0.15 0 )
assign surf = switch equal surface_pref 1 ( if unpaved then 1.2 else 0 ) switch equal surface_pref 2 ( if ( or unpaved and surface= or highway=path highway=track ) then 0 else 0.8 ) 0
assign dark = if not prefer_lit then 0 else switch lit=yes 0 switch lit=no 2 0.7
assign costfactor = switch and highway= not route=ferry 10000 switch not footaccess 10000 switch or highway=motorway highway=motorway_link 10000 switch or highway=construction highway=proposed 10000 switch route=ferry 10000 switch highway=steps if avoid_steps then 12 else 2 add classcost add noise add green add surf dark
---context:node
assign footaccess = switch foot= switch or access=private access=no false true switch or foot=private foot=no false true
assign initialcost = if not footaccess then 1000000 else switch highway=traffic_signals 35 switch highway=crossing 8 0
`;
/* Cycling: bike paths first, then painted lanes and quiet streets; footpaths only where bikes are allowed */
const RIDE_PROFILE = `---context:global
assign avoid_main = true
assign prefer_lit = false
assign scenic = true
assign avoid_steps = true
assign surface_pref = 0
assign avoid_hills = false
assign validForBikes = true
assign processUnusedTags = true
assign turnInstructionMode = 0
assign downhillcost = if avoid_hills then 60 else 20
assign downhillcutoff = 2.5
assign uphillcost = if avoid_hills then 160 else 60
assign uphillcutoff = 1.5
assign elevationpenaltybuffer = 5
assign elevationmaxbuffer = 10
assign elevationbufferreduce = 0
assign pass1coefficient = 1.5
assign pass2coefficient = 0
---context:way
assign turncost = 30
assign initialcost = 0
assign defaultaccess = switch access= not motorroad=yes switch or access=private access=no false true
assign ok = or bicycle=yes or bicycle=designated bicycle=permissive
assign access2 = switch bicycle= switch vehicle= defaultaccess switch or vehicle=private vehicle=no false true switch or bicycle=private or bicycle=no bicycle=dismount false true
assign walkable = switch foot= defaultaccess switch or foot=private foot=no false true
assign lane = or cycleway=lane or cycleway=track or cycleway:left=lane or cycleway:left=track or cycleway:both=lane cycleway:both=track
assign unpaved = or surface=gravel or surface=fine_gravel or surface=dirt or surface=ground or surface=grass or surface=unpaved surface=compacted
assign classcost = switch highway=cycleway 1.0 switch highway=path if ok then 1.05 else 1.9 switch highway=footway if ok then 1.1 else 6 switch highway=pedestrian if ok then 1.6 else 6 switch highway=track 1.4 switch highway=bridleway 5 switch highway=living_street 1.3 switch highway=residential 1.35 switch highway=service switch or service=driveway service=parking_aisle 4 1.9 switch highway=unclassified 1.5 switch highway=road 1.6 switch or highway=tertiary highway=tertiary_link if lane then 1.45 else if avoid_main then 2.0 else 1.5 switch or highway=secondary highway=secondary_link if lane then 1.9 else if avoid_main then 3.0 else 1.7 switch or highway=primary highway=primary_link if lane then 2.6 else if avoid_main then 4.2 else 2.0 switch or highway=trunk highway=trunk_link 7 4
assign wrongway = if reversedirection=yes then ( or oneway=yes junction=roundabout ) else oneway=-1
assign contra = or cycleway=opposite or cycleway=opposite_lane oneway:bicycle=no
assign onewaycost = if ( and wrongway not contra ) then 5 else 0
assign noise = if not avoid_main then 0 else switch estimated_noise_class= 0 switch estimated_noise_class=1 0.03 switch estimated_noise_class=2 0.07 switch estimated_noise_class=3 0.15 switch estimated_noise_class=4 0.3 0.5
assign green = if not scenic then 0 else min ( switch estimated_river_class= 0.2 0 ) ( switch estimated_forest_class= 0.2 0 )
assign surf = switch equal surface_pref 1 ( if unpaved then 1.5 else 0 ) switch equal surface_pref 2 ( if unpaved then 0 else 0.5 ) if unpaved then 0.25 else 0
assign dark = if not prefer_lit then 0 else switch lit=yes 0 switch lit=no 2 0.7
assign costfactor = switch and highway= not route=ferry 10000 switch or highway=motorway highway=motorway_link 10000 switch or highway=construction highway=proposed 10000 switch route=ferry 10000 switch not access2 ( if walkable then 8 else 10000 ) switch highway=steps if avoid_steps then 60 else 15 add classcost add onewaycost add noise add green add surf dark
---context:node
assign access2 = switch bicycle= switch or access=private access=no false true switch or bicycle=private bicycle=no false true
assign initialcost = if not access2 then 1000000 else switch highway=traffic_signals 60 switch highway=crossing 8 0
`;
const BR = 'https://brouter.de/brouter', VH = 'https://valhalla1.openstreetmap.de';
const legs = new Map();
/* Legs of a chosen course. Routing between its points again could take a shortcut, so their exact path is saved. */
const pinned = new Map();
const stopPairs = (pl = S) => { const st = pl.stops.map(s => [s.lon, s.lat]), out = st.slice(1).map((b, i) => [st[i], b]); if (pl.end === 'loop' && st.length > 1) out.push([st[st.length - 1], st[0]]); return out; };
const pinnedLegs = (pl = S) => stopPairs(pl).map(p => pinned.get(legKey(p, pl)) || 0);
/* Every known path of a plan, so reopening it needs no routing. Links carry only the pinned ones. */
const packedOf = new WeakMap();
const knownLegs = pl => stopPairs(pl).map(p => { const k = legKey(p, pl), t = legs.get(k); if (!t || t.pts.length < 2) return 0; if (!packedOf.has(t)) packedOf.set(t, packTrack(t)); return (pinned.has(k) ? '!' : '') + packedOf.get(t); });
function loadPinned(g, pl = S, all = false) {
  if (Array.isArray(g)) stopPairs(pl).forEach((p, i) => {
    if (typeof g[i] !== 'string') return; const pin = !all || g[i][0] === '!', s = g[i].replace(/^!/, ''), t = unpackTrack(s), k = legKey(p, pl);
    if (t.pts.length > 1) { legs.set(k, t); if (pin) pinned.set(k, s); }
  });
}
const optKey = (pl = S) => { const o = pl.opt; return (pl.mode === 'ride' ? 'b' : '') + [o.main, o.scenic, o.flat, o.lit, o.nosteps, o.surf].join(''); };
const ptKey = p => p[0].toFixed(5) + ',' + p[1].toFixed(5);
const legKey = (pts, pl = S) => optKey(pl) + '|' + pts.map(ptKey).join('|');
let chain = Promise.resolve(), profiles = store.get('profiles', {}), brDownUntil = 0, brMs = 0;
function queued(fn) { const p = chain.then(fn, fn); chain = p.then(() => sleep(120), () => sleep(120)); return p; }
class Stale extends Error {}
async function get(url, opt = {}, ms = 30000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { ...opt, signal: c.signal }); return { ok: r.ok, text: await r.text() }; } finally { clearTimeout(t); }
}
/* One uploaded profile per set of options. Passing options on each request is unreliable: the server
   can answer with the settings of the request before it. */
function profileText(pl) {
  const o = pl.opt, v = { avoid_main: !!o.main, prefer_lit: !!o.lit, scenic: !!o.scenic, avoid_steps: !!o.nosteps, avoid_hills: !!o.flat, surface_pref: +o.surf };
  return Object.entries(v).reduce((t, [k, x]) => t.replace(new RegExp(`assign ${k} = \\S+`), `assign ${k} = ${x}`), pl.mode === 'ride' ? RIDE_PROFILE : PROFILE);
}
async function profile4(key, pl, fresh) {
  const p = profiles[key]; if (p && !fresh && Date.now() - p.t < 6 * 3600e3) return p.id;
  const r = await get(BR + '/profile', { method: 'POST', body: profileText(pl) }), id = JSON.parse(r.text).profileid; if (!id) throw new Error('profile rejected');
  profiles[key] = { id, t: Date.now() }; store.set('profiles', profiles); return id;
}
async function brouter(pts, live, pl) {
  const key = optKey(pl);
  let renewed = false;
  for (let tries = 0; ; tries++) {
    if (!live()) throw new Stale();
    const id = await profile4(key, pl), t0 = Date.now();
    const r = await get(`${BR}?lonlats=${pts.map(p => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join('|')}&profile=${id}&alternativeidx=0&format=geojson`); brMs = Date.now() - t0;
    let j = null; try { j = JSON.parse(r.text); } catch { /* error replies are plain text */ }
    if (j && j.features) return parseBrouter(j);
    if (/watchdog|too many|timeout/i.test(r.text)) {
      /* Long multi-point requests get killed when the server is busy, so take them a leg at a time */
      if (tries && pts.length > 2) { const out = []; for (let i = 1; i < pts.length; i++) { out.push(await brouter([pts[i - 1], pts[i]], live, pl)); await sleep(150); } return joinTracks(out).track; }
      if (tries < 4) { await sleep(1200 * (tries + 1)); continue; }
    }
    if (!renewed && !/not mapped|island|no track|not found/i.test(r.text)) { renewed = true; await profile4(key, pl, true); continue; }
    const e = new Error(r.text.slice(0, 120)); e.noPath = /not mapped|island|no track|not found/i.test(r.text); throw e;
  }
}
/* Backup router: no path types, but keeps the app working if BRouter is unavailable */
async function valhalla(pts, pl = S) {
  const o = pl.opt, ride = pl.mode === 'ride', body = { locations: pts.map((p, i) => ({ lon: p[0], lat: p[1], type: i && i < pts.length - 1 ? 'through' : 'break' })), costing: ride ? 'bicycle' : 'pedestrian', directions_type: 'none',
    costing_options: ride ? { bicycle: { bicycle_type: 'Hybrid', use_roads: o.main ? 0.1 : 0.5, use_hills: o.flat ? 0.1 : 0.5 } } : { pedestrian: { walkway_factor: 0.6, sidewalk_factor: 0.9, step_penalty: o.nosteps ? 120 : 10, use_hills: o.flat ? 0.1 : 0.5, use_lit: o.lit ? 1 : 0 } } };
  const r = await get(VH + '/route', { method: 'POST', body: JSON.stringify(body) }), j = JSON.parse(r.text);
  if (!j.trip) { const e = new Error(j.error || 'no route'); e.noPath = true; throw e; }
  const line = j.trip.legs.flatMap(l => decodePolyline6(l.shape)), t = emptyTrack();
  let h = null;
  try { const q = await get(VH + '/height', { method: 'POST', body: JSON.stringify({ shape: line.map(p => ({ lon: p[0], lat: p[1] })) }) }); h = JSON.parse(q.text).height; } catch { /* flat is better than nothing */ }
  line.forEach((p, i) => pushPt(t, [p[0], p[1], h ? h[i] : null]));
  t.backup = true; return t;
}
/* strict: for suggestions, fail rather than swap in a router that doesn't know path types */
function fetchTrack(pts, live = () => true, strict = false, plan = S) {
  const pl = { opt: { ...plan.opt }, mode: plan.mode }, k = legKey(pts, pl); if (legs.has(k)) return Promise.resolve(legs.get(k));
  const back = pts.length === 2 && legKey([pts[1], pts[0]], pl); if (back && pinned.has(back) && legs.has(back)) { const t = reverseTrack(legs.get(back)); legs.set(k, t); pinned.set(k, packTrack(t)); return Promise.resolve(t); }
  return queued(async () => {
    if (!live()) throw new Stale(); if (legs.has(k)) return legs.get(k);
    let t, err;
    if (Date.now() > brDownUntil) try { t = await brouter(pts, live, pl); } catch (e) { if (e instanceof Stale) throw e; err = e; if (!e.noPath) brDownUntil = Date.now() + 60000; }
    if (!t && strict && err && err.noPath) throw err;
    if (!t) try { t = await valhalla(pts, pl); } catch (e) { throw err && err.noPath ? err : e; }
    if (t.backup) return t; /* ask again next time, in case the main router is back */
    if (legs.size > 400) for (const q of legs.keys()) if (!pinned.has(q)) { legs.delete(q); break; }
    legs.set(k, t); return t;
  });
}
let routeN = 0;
async function route() {
  const n = ++routeN, live = () => n === routeN, st = S.stops, pairs = [];
  for (let i = 1; i < st.length; i++) pairs.push([st[i - 1], st[i]]);
  if (S.end === 'loop' && st.length > 1) pairs.push([st[st.length - 1], st[0]]);
  if (!pairs.length) { R = null; $('busy').hidden = true; show(); return; }
  $('busy').hidden = false;
  const out = []; let bad = 0, done = false;
  /* When the main router is slow, draw a quick route meanwhile and swap in the real one when it lands */
  const quick = setTimeout(async () => {
    const q = [...out];
    for (let i = q.length; i < pairs.length; i++) { const p = pairs[i].map(s => [s.lon, s.lat]), k = legs.get(legKey(p)); try { q[i] = dist(...p) < 3 ? null : k || (await valhalla(p, S)); } catch { return; } if (!live() || done) return; }
    const j = joinTracks(q); if (j.track.pts.length > 1) { build(j.track, j.starts); toast('The routing service is slow right now. This is a quick route while the runner-friendly one loads.', 7000); }
  }, 4500);
  for (const [a, b] of pairs) {
    const A = [a.lon, a.lat], B = [b.lon, b.lat];
    try { out.push(dist(A, B) < 3 ? null : await fetchTrack([A, B], live)); }
    catch (e) {
      if (e instanceof Stale) { clearTimeout(quick); return; }
      bad++; const t = emptyTrack(); pushPt(t, [...A, null]); pushPt(t, [...B, null]); out.push(t);
    }
    if (!live()) { clearTimeout(quick); return; }
  }
  done = true; clearTimeout(quick); $('busy').hidden = true;
  if (bad) toast(navigator.onLine === false ? 'You\u2019re offline, so new parts of the route are straight lines.' : 'No path found for part of the route, so it\u2019s drawn straight. Try moving that stop onto a street or trail.', 6000);
  const { track, starts } = joinTracks(out);
  if (track.pts.length < 2) { R = null; show(); return; }
  build(track, starts);
  if (legArrive != null) { const t = legArrive; legArrive = null; if (multi()) { moveLeg(DAY.at, t - lenOf(curLeg())); dayShow(); } }
  save();
}
let legArrive = null; /* minutes after midnight this leg should finish by, once its route is known */
function build(fwd, starts) { R = measure(fwd, starts, S); show(); }
function measure(fwd, starts, pl) {
  const c = cumDist(fwd.pts), half = c[c.length - 1], stopD = pl.stops.map((_, i) => (i < starts.length ? c[starts[i]] : half));
  const track = pl.end === 'back' ? joinTracks([fwd, reverseTrack(fwd)]).track : fwd;
  return { track, fwd, starts, stopD, P: profile(track), mx: mix(track) };
}

/* ---------- pace and ETA ---------- */
function pacerOf(pl, base, L, over) { const p = pl.pace, ride = pl.mode === 'ride', k = ride ? 'even' : p.plan; return makePacer(k, p.params[k], base, L, ride ? {} : over ?? p.over, ride ? 60 : 120); }
const baseOf = pl => (pl.mode === 'ride' ? pl.pace.ride : pl.pace.base);
function simFor(pl, r) {
  const p = pl.pace, P = r.P, ride = pl.mode === 'ride', o = { ride, hills: p.hills, lights: r.mx.lightsAt, lightWait: p.light, pauses: pl.stops.map((s, i) => ({ d: r.stopD[i], s: (s.pause || 0) * 60 })) };
  const go = base => simulate(P, pacerOf(pl, base, P.L), o), lo = ride ? 65 : 120, hi = ride ? 720 : 1500;
  let base = baseOf(pl), miss = false;
  if (p.goal === 'time') { const b = solveBase(p.time, x => go(x).total, lo, hi); if (b) base = b; else { miss = true; base = clamp((p.time / P.L) * 1000, lo, hi); } }
  const s = go(base); s.base = base; s.miss = miss; s.est = s.total; return s;
}
function runSim() {
  if (!R) { SIM = null; return; }
  SIM = simFor(S, R);
  const leg = curLeg();
  if (leg && leg.dur != null) { const k = (leg.dur * 60) / SIM.total; SIM.T = SIM.T.map(t => t * k); SIM.total = leg.dur * 60; }
  if (multi()) { SIM.start = legMs(leg.start); return; }
  const w = S.when, at = w.mode !== 'now' && w.date && w.time ? new Date(w.date + 'T' + w.time).getTime() : NaN;
  SIM.start = w.mode === 'arrive' && at ? at - SIM.total * 1000 : w.mode === 'leave' && at ? at : Date.now();
}
const timeAt = d => sampleAt(R.P, SIM.T, d);

/* ---------- drawing the plan ---------- */
function show() { runSim(); noteLeg(); stats(); drawRoute(); drawChart(); renderMix(); stopMeta(); renderPace(); renderLegs(); renderDay(); }
function repace() { runSim(); noteLeg(); stats(); drawTimes(); drawChart(); stopMeta(); renderPace(); renderLegs(); renderDay(); save(); }
function stats() {
  $('s-km').textContent = R ? (R.P.L / 1000).toFixed(R.P.L < 99950 ? 1 : 0) : '0.0';
  $('s-time').textContent = SIM ? fmtDur(SIM.total) : '0:00'; $('stats').classList.toggle('long', !!SIM && SIM.total >= 3600);
  $('s-timel').textContent = SIM && SIM.waiting ? 'with stops' : { run: 'running', walk: 'walking', ride: 'riding' }[kindOf(S)];
  const arr = !multi() && S.when.mode === 'arrive' && S.when.time;
  $('s-eta').innerHTML = SIM ? esc(clock(arr ? SIM.start : SIM.start + SIM.total * 1000)).replace(/\u00a0(am|pm)/, '<small style="font-size:.6em">\u2009$1</small>') : '&ndash;';
  $('s-etal').textContent = arr ? 'leave by' : 'finish';
  $('s-up').textContent = R ? Math.round(R.P.up) : 0; $('s-down').textContent = R ? Math.round(R.P.down) : 0;
  $('prof').hidden = !R; $('howto').hidden = S.stops.length > 1;
}
function renderMix() {
  if (!R) { $('mix').innerHTML = ''; return; }
  const { cls, L, srf, lit, lights } = R.mx, pc = x => Math.round((100 * x) / L);
  $('mix').innerHTML = '<ul>' + cls.map((m, i) => (pc(m) ? `<li><i style="--c:var(--c${i})"></i>${i === 0 && S.mode === 'ride' ? 'Bike path or trail' : CLASS_NAMES[i]}<b>${pc(m)}%</b></li>` : '')).join('') + '</ul>'
    + (cls[4] / L > 0.5 ? '<p>This came from the backup router, which doesn\u2019t know path types, surfaces or traffic lights.</p>' : `<p>${lights ? `${lights} set${lights > 1 ? 's' : ''} of traffic lights` : 'No traffic lights mapped'}, ${srf[2] / L > 0.03 ? pc(srf[2]) + '% gravel or dirt' : 'sealed or unlisted surface'}${lit[1] / L > 0.05 ? `, at least ${pc(lit[1])}% lit` : ''}.</p>`);
}
const letter = i => { let k = 0; for (let j = 0; j < i; j++) if (!S.stops[j].via) k++; return String.fromCharCode(65 + (k % 26)); };
const IC = {
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>', down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};
function renderStops() {
  const vias = S.stops.filter(s => s.via).length;
  $('stops').innerHTML = S.stops.map((s, i) => (s.via ? '' : `<li data-id="${s.id}"><span class="pin">${letter(i)}</span>
    <span class="nm">${esc(s.name)}<small></small></span>
    <span class="bt">${i ? `<button data-a="up" aria-label="Move ${esc(s.name)} earlier">${IC.up}</button>` : ''}<button data-a="x" aria-label="Remove ${esc(s.name)}">${IC.x}</button></span>
    <span class="more"><label>Stop here for <select data-a="pause" aria-label="Minutes stopped at ${esc(s.name)}">${[0, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(m => `<option value="${m}"${m === s.pause ? ' selected' : ''}>${m ? m + ' min' : 'no time'}</option>`).join('')}</select></label><button data-a="ins">Insert stop after</button></span></li>`)).join('')
    + (vias ? `<li><span></span><span class="nm"><small>${vias} shaping point${vias > 1 ? 's' : ''} on the map. Tap one to remove it.</small></span><span class="bt"><button data-a="novia" aria-label="Remove all shaping points">${IC.x}</button></span></li>` : '');
  drawMarkers(); stopMeta();
}
function stopMeta() {
  document.querySelectorAll('#stops li[data-id]').forEach(li => {
    const i = S.stops.findIndex(s => s.id === +li.dataset.id), sm = li.querySelector('small'), more = li.querySelector('.more');
    more.hidden = openStop !== +li.dataset.id && !S.stops[i].pause;
    if (!R || !SIM || R.stopD[i] == null) { sm.textContent = i ? '' : 'Start'; return; }
    const d = R.stopD[i], t = timeAt(Math.max(0, d - R.P.ds)) , ms = SIM.start + t * 1000;
    sm.textContent = i ? `${(d / 1000).toFixed(1)} km, arrive ${clock(ms)}` : `Start, ${clockDay(SIM.start)}`;
  });
}
$('stops').addEventListener('click', e => {
  const b = e.target.closest('[data-a]'), li = e.target.closest('li'); if (!li) return;
  const i = S.stops.findIndex(s => s.id === +li.dataset.id);
  if (!b) { if (i >= 0 && !e.target.closest('.more')) { openStop = openStop === S.stops[i].id ? null : S.stops[i].id; stopMeta(); } return; }
  if (b.dataset.a === 'x') change(() => { S.stops.splice(i, 1); tidy(); });
  if (b.dataset.a === 'ins') { insertAfter = S.stops[i].id; insertNote(); $('q').focus(); }
  if (b.dataset.a === 'novia') change(() => (S.stops = S.stops.filter(s => !s.via)));
  if (b.dataset.a === 'up') change(() => { const real = S.stops.filter(s => !s.via), k = real.findIndex(s => s.id === +li.dataset.id); [real[k - 1], real[k]] = [real[k], real[k - 1]]; S.stops = real; });
});
$('stops').addEventListener('change', e => { if (e.target.dataset.a === 'pause') { const s = S.stops.find(s => s.id === +e.target.closest('li').dataset.id); s.pause = +e.target.value; repace(); } });
/* The next place picked, by search or on the map, goes in after this stop */
let insertAfter = null;
function insertNote() {
  const i = S.stops.findIndex(s => s.id === insertAfter); if (i < 0) insertAfter = null;
  $('ins').hidden = insertAfter == null; if (insertAfter != null) $('ins-t').textContent = `The next place you pick goes in after ${S.stops[i].name}.`;
  $('q').placeholder = insertAfter == null ? 'Add a stop: place, trail or parkrun' : 'Insert a stop: place, trail or parkrun';
}
/* Where a new stop fits best: on the leg whose path passes closest */
function bestIndex(p) {
  if (!R || S.stops.length < 2) return S.stops.length;
  let bd = Infinity, bi = 0; R.fwd.pts.forEach((q, i) => { const d = dist(p, q); if (d < bd) { bd = d; bi = i; } });
  let k = 0; while (k + 1 < R.starts.length && R.starts[k + 1] < bi) k++; return k + 1;
}
/* The first stop, and the last on one-way routes, can't be shaping points */
function tidy() {
  while (S.stops.length && S.stops[0].via) S.stops.shift();
  if (S.end !== 'loop') while (S.stops.length > 1 && S.stops[S.stops.length - 1].via) S.stops.pop();
}

/* ---------- elevation strip ---------- */
const cv = $('chart'), cx = cv.getContext('2d');
function drawChart() {
  if (!R || $('p-route').hidden) return;
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1; if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, W, H);
  const P = R.P, l = 30, r = 4, top = 8, strip = H - 26, base = strip - 5;
  let lo = Infinity, hi = -Infinity; for (const v of P.e) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (hi - lo < 20) { const m = (hi + lo) / 2; lo = m - 10; hi = m + 10; }
  const X = d => l + (d / P.L) * (W - l - r), Y = v => base - ((v - lo) / (hi - lo)) * (base - top - 2);
  cx.font = '13px Barlow, sans-serif'; cx.fillStyle = css('--mute'); cx.strokeStyle = css('--line'); cx.lineWidth = 1;
  cx.textBaseline = 'middle'; cx.textAlign = 'right';
  for (const v of [lo, hi]) { cx.beginPath(); cx.moveTo(l, Math.round(Y(v)) + 0.5); cx.lineTo(W - r, Math.round(Y(v)) + 0.5); cx.stroke(); cx.fillText(Math.round(v), l - 6, clamp(Y(v), 8, H)); }
  const st = Math.max(1, Math.floor(P.n / W));
  cx.beginPath(); cx.moveTo(X(0), base); for (let i = 0; i <= P.n; i += st) cx.lineTo(X(i * P.ds), Y(P.e[i])); cx.lineTo(X(P.L), Y(P.e[P.n])); cx.lineTo(X(P.L), base); cx.closePath();
  cx.fillStyle = css('--soft'); cx.fill();
  cx.beginPath(); for (let i = 0; i <= P.n; i += st) cx.lineTo(X(i * P.ds), Y(P.e[i])); cx.lineTo(X(P.L), Y(P.e[P.n])); cx.strokeStyle = css('--ink'); cx.lineWidth = 2; cx.lineJoin = 'round'; cx.stroke();
  for (let i = 1, a = 0; i <= P.n; i++) if (i === P.n || P.cls[i + 1] !== P.cls[i]) { cx.fillStyle = css('--c' + P.cls[i]); cx.fillRect(X(a * P.ds), strip, Math.max(1, X(i * P.ds) - X(a * P.ds)), 6); a = i; }
  const km = P.L / 1000, tick = [1, 2, 5, 10, 20].find(t => km / t <= W / 46) || 50;
  cx.fillStyle = css('--mute'); cx.textBaseline = 'alphabetic'; cx.textAlign = 'center';
  for (let k = tick; k < km - tick * 0.3; k += tick) cx.fillText(k, X(k * 1000), H - 3);
  cx.textAlign = 'left'; cx.fillText('0', l, H - 3); cx.textAlign = 'right'; cx.fillText(km.toFixed(1) + ' km', W - r, H - 3);
  const d = hoverD ?? (onRoute ? onRoute.d : null);
  if (d != null) { cx.strokeStyle = css('--ink'); cx.lineWidth = 1; cx.beginPath(); cx.moveTo(X(d), top - 4); cx.lineTo(X(d), strip + 6); cx.stroke(); cx.fillStyle = css('--ink'); cx.beginPath(); cx.arc(X(d), Y(sampleAt(P, P.e, d)), 5, 0, 7); cx.fill(); cx.strokeStyle = css('--bg'); cx.lineWidth = 2; cx.stroke(); }
  drawChart.x = X; drawChart.l = l; drawChart.w = W - l - r;
  readout();
}
function readout() {
  if (!R || !SIM) return;
  const P = R.P, el = $('prof-t');
  if (hoverD != null) {
    const i = clamp(Math.ceil(hoverD / P.ds), 1, P.n), g = P.g[i] * 100;
    el.textContent = `${(hoverD / 1000).toFixed(1)} km: ${Math.round(sampleAt(P, P.e, hoverD))} m high, ${Math.abs(g) < 0.5 ? 'flat' : Math.abs(g).toFixed(0) + '% ' + (g > 0 ? 'up' : 'down')}, ${rate(SIM.pace[i])}, ${clock(SIM.start + timeAt(hoverD) * 1000)}`;
  } else if (onRoute) el.textContent = `You\u2019re at ${(onRoute.d / 1000).toFixed(1)} km with ${((P.L - onRoute.d) / 1000).toFixed(1)} km to go. Finish about ${clock(Date.now() + (SIM.total - timeAt(onRoute.d)) * 1000)}.`;
  else el.textContent = P.hasEle ? `${Math.round(P.up)} m up, ${Math.round(P.down)} m down. Average ${rate((SIM.moving / P.L) * 1000)}.` : 'No height data for this route, so it\u2019s paced as flat.';
}
function scrub(x) { if (!R) return; hoverD = x == null ? null : clamp((x - drawChart.l) / drawChart.w, 0, 1) * R.P.L; drawChart(); moveDot(); }
cv.addEventListener('pointermove', e => scrub(e.offsetX)); cv.addEventListener('pointerdown', e => scrub(e.offsetX));
cv.addEventListener('pointerleave', () => scrub(null)); cv.addEventListener('pointercancel', () => scrub(null));
cv.addEventListener('keydown', e => { if (!R || !/^Arrow(Left|Right)$/.test(e.key)) return; e.preventDefault(); hoverD = clamp((hoverD ?? 0) + (e.key === 'ArrowRight' ? 1 : -1) * Math.max(100, R.P.L / 100), 0, R.P.L); drawChart(); moveDot(); });
cv.addEventListener('blur', () => scrub(null));
new ResizeObserver(() => drawChart()).observe(cv);

/* ---------- map ---------- */
let map = null, ready = false, popup = null, ghost = null, dot = null, meMk = null; const marks = new Map();
const isDark = matchMedia('(prefers-color-scheme:dark)');
const FC = f => ({ type: 'FeatureCollection', features: f });
const line = (c, p = {}) => ({ type: 'Feature', properties: p, geometry: { type: 'LineString', coordinates: c } });
const point = (c, p = {}) => ({ type: 'Feature', properties: p, geometry: { type: 'Point', coordinates: c } });
async function mapStyle() {
  const dk = isDark.matches;
  const T = dk ? { bg: '#16211e', park: '#1b352b', wood: '#193026', water: '#17333f', way: '#24505f', road: '#2b3733', street: '#25302c', free: '#61726b', rail: '#2a3531' } : { bg: '#f6f7f4', park: '#d9edda', wood: '#cbe6ce', water: '#b9deec', way: '#a3d2e5', road: '#e2e5e0', street: '#e9ebe7', free: '#a9b1ab', rail: '#dfe2dd' };
  let s;
  try { s = await (await fetch(`https://tiles.openfreemap.org/styles/${dk ? 'dark' : 'positron'}`)).json(); }
  catch { return { version: 8, sources: {}, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', layers: [{ id: 'background', type: 'background', paint: { 'background-color': T.bg } }] }; }
  const paint = (l, o) => (l.paint = { ...l.paint, ...o });
  for (const l of s.layers) {
    if (l.id === 'background') paint(l, { 'background-color': T.bg });
    else if (l.id === 'park' || l.id === 'landuse_park') paint(l, { 'fill-color': T.park, 'fill-opacity': 1 });
    else if (l.id === 'landcover_wood') paint(l, { 'fill-color': T.wood, 'fill-opacity': 0.8 });
    else if (l.id === 'water') paint(l, { 'fill-color': T.water });
    else if (l.id === 'waterway') paint(l, { 'line-color': T.way });
    else if (/rail/.test(l.id) && l.type === 'line') paint(l, { 'line-color': T.rail });
    else if (/highway.name.(major|motorway|other|minor)/.test(l.id)) paint(l, { 'text-color': css('--mute'), 'text-opacity': 0.75 });
    else if (/highway.name.path/.test(l.id)) { l.minzoom = 14; paint(l, { 'text-color': css('--c0'), 'text-halo-color': T.bg, 'text-halo-width': 1.6 }); }
  }
  /* Council boundaries go too, since they look like dotted freeways. Swap the car-first road lines for a walking-first set: paths are the bold lines, roads the faint ones, freeways dots */
  const car = l => l.type === 'line' && l['source-layer'] === 'transportation' && !/rail|pier/.test(l.id), at = s.layers.findIndex(car);
  s.layers = s.layers.filter(l => !car(l) && !/shield|oneway|boundary/.test(l.id)); s.layers.splice(at < 0 ? s.layers.length : at, 0, ...streets(T)); return s;
}
function streets(T) {
  const g = css('--path'), cl = ['get', 'class'], sub = ['get', 'subclass'], lines = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
  const wide = (...z) => ['interpolate', ['exponential', 1.4], ['zoom'], ...z], cap = { 'line-cap': 'round', 'line-join': 'round' };
  const free = ['any', ['==', cl, 'motorway'], ['all', ['==', ['get', 'expressway'], 1], ['==', ['get', 'foot'], 'no'], ['==', ['get', 'bicycle'], 'no']]];
  const lay = (id, filter, paint, o = {}) => ({ id, type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', filter: ['all', lines, filter], layout: cap, paint, ...o });
  const main = ['Trail', 'Path', 'path', 'Track', 'Promenade', 'Walk', 'Esplanade', 'Bikeway', 'Mall', 'Linear'].map(w => ['in', w, ['coalesce', ['get', 'name'], '']]); /* short named laneways stay thin */
  const named = ['all', ['==', cl, 'path'], ['any', ...main], ['match', sub, ['cycleway', 'path', 'footway', 'pedestrian', 'bridleway'], true, false]], nm = { 'source-layer': 'transportation_name', minzoom: 13 };
  return [
    { id: 'w-plaza', type: 'fill', source: 'openmaptiles', 'source-layer': 'transportation', filter: ['all', ['match', ['geometry-type'], ['Polygon', 'MultiPolygon'], true, false], ['==', sub, 'pedestrian']], paint: { 'fill-color': g, 'fill-opacity': 0.13 } },
    lay('w-street', ['match', cl, ['minor', 'service'], true, false], { 'line-color': T.street, 'line-width': wide(12.5, 0.4, 14, 1, 16, 3.4, 18, 9) }, { minzoom: 12.5 }),
    lay('w-road', ['all', ['match', cl, ['trunk', 'primary', 'secondary', 'tertiary'], true, false], ['!', free]], { 'line-color': T.road, 'line-width': wide(9, 0.4, 12, 0.9, 14, 1.6, 16, 4, 18, 10) }, { minzoom: 9 }),
    lay('w-free', free, { 'line-color': T.free, 'line-width': wide(7, 1, 12, 1.7, 16, 3), 'line-dasharray': [0, 2.4] }),
    lay('w-foot', ['all', ['==', cl, 'path'], ['match', sub, ['footway', 'steps', 'corridor'], true, false]], { 'line-color': g, 'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.35, 16, 0.6], 'line-width': wide(13, 0.5, 15, 1.1, 17, 2.4, 19, 4.5) }, { minzoom: 13 }),
    lay('w-path', ['any', ['==', cl, 'track'], ['all', ['==', cl, 'path'], ['match', sub, ['cycleway', 'path', 'pedestrian', 'bridleway'], true, false]]], { 'line-color': g, 'line-opacity': 0.8, 'line-width': wide(12, 1, 14, 2.4, 16, 4.5, 18, 8) }),
    lay('w-mainc', named, { 'line-color': T.bg, 'line-width': wide(13, 5, 14, 7, 16, 11, 18, 17) }, nm),
    lay('w-main', named, { 'line-color': g, 'line-width': wide(13, 3, 14, 4.6, 16, 7.5, 18, 12) }, nm),
  ];
}
function overlays() {
  /* Everything goes above every street and below the place names. Some styles keep a label layer under the streets, so look for the first label after the last line. */
  const c = n => css(n), all = map.getStyle().layers, last = all.reduce((a, l, i) => (l.type === 'symbol' ? a : i), -1), labels = (all[last + 1] || {}).id;
  const src = (id, d) => map.getSource(id) || map.addSource(id, { type: 'geojson', data: d });
  const lay = (o, before) => map.getLayer(o.id) || map.addLayer(o, before);
  const cap = { 'line-cap': 'round', 'line-join': 'round' }, col = ['match', ['get', 'c'], 0, c('--c0'), 1, c('--c1'), 2, c('--c2'), 3, c('--c3'), c('--c4')];
  src('trails', FC(TRAILS.flatMap(t => t.lines.map(l => line(l, { i: t.i, n: t.n }))))); src('pick', FC([])); src('alt', FC([])); src('route', FC([])); src('hit', FC([])); src('kms', FC([]));
  src('pk', FC(PARKRUNS.map((p, i) => point(p.p, { i, n: p.n })))); src('tk', FC(TRACKS.map((p, i) => point(p.p, { i, n: p.n }))));
  const om = map.getSource('openmaptiles');
  if (om) lay({ id: 'oval', type: 'fill', source: 'openmaptiles', 'source-layer': 'landuse', filter: ['==', ['get', 'class'], 'track'], paint: { 'fill-color': c('--trk'), 'fill-opacity': 0.35 } }, labels);
  lay({ id: 'trails', type: 'line', source: 'trails', layout: cap, paint: { 'line-color': c('--path'), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13.4, 0.85, 14.6, 0.25], 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 12, 3.6, 14, 5, 16, 11] } }, labels);
  src('others', FC([])); src('opts', FC([])); const byMode = ['match', ['get', 'k'], 'ride', c('--ride'), c('--deep')];
  lay({ id: 'othersc', type: 'line', source: 'others', layout: cap, paint: { 'line-color': c('--bg'), 'line-width': 7 } }, labels);
  lay({ id: 'others', type: 'line', source: 'others', layout: cap, paint: { 'line-color': byMode, 'line-width': 4, 'line-opacity': 0.85 } }, labels);
  lay({ id: 'pick', type: 'line', source: 'pick', layout: cap, paint: { 'line-color': c('--c0'), 'line-width': 7, 'line-opacity': 0.9 } }, labels);
  lay({ id: 'alt', type: 'line', source: 'alt', layout: cap, paint: { 'line-color': c('--ink'), 'line-width': 5, 'line-opacity': 0.8, 'line-dasharray': [1, 1.6] } }, labels);
  lay({ id: 'rcase', type: 'line', source: 'route', layout: cap, paint: { 'line-color': c('--deep'), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6.5, 15, 11] } }, labels);
  lay({ id: 'route', type: 'line', source: 'route', layout: cap, paint: { 'line-color': col, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 15, 6.5] } }, labels);
  lay({ id: 'hit', type: 'line', source: 'hit', layout: cap, paint: { 'line-color': '#000', 'line-opacity': 0.001, 'line-width': 28 } });
  if (!map.hasImage('arrow')) { const k = 24, a = document.createElement('canvas'); a.width = a.height = k; const g = a.getContext('2d'); g.strokeStyle = '#fff'; g.lineWidth = 4; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(9, 5); g.lineTo(16, 12); g.lineTo(9, 19); g.stroke(); map.addImage('arrow', g.getImageData(0, 0, k, k), { pixelRatio: 2 }); }
  lay({ id: 'arrows', type: 'symbol', source: 'hit', minzoom: 12, layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'arrow', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
  const font = ['Noto Sans Bold'];
  const fives = v => ['step', ['zoom'], ['case', ['get', 'f'], v, 0], 11.6, v]; /* zoomed out, only every fifth kilometre */
  lay({ id: 'kms', type: 'circle', source: 'kms', minzoom: 9, paint: { 'circle-radius': fives(9), 'circle-color': c('--bg'), 'circle-stroke-color': c('--ink'), 'circle-stroke-width': fives(1.5) } });
  lay({ id: 'kmt', type: 'symbol', source: 'kms', minzoom: 9, layout: { 'text-field': ['get', 'k'], 'text-font': font, 'text-size': fives(11), 'text-allow-overlap': true }, paint: { 'text-color': c('--ink') } });
  lay({ id: 'kmw', type: 'symbol', source: 'kms', minzoom: 9.5, layout: { 'text-field': ['get', 't'], 'text-font': font, 'text-size': fives(11), 'text-offset': [0, 1.05], 'text-anchor': 'top', 'text-padding': 1 }, paint: { 'text-color': c('--ink'), 'text-halo-color': c('--bg'), 'text-halo-width': 1.8 } });
  lay({ id: 'opts', type: 'circle', source: 'opts', paint: { 'circle-radius': 5.5, 'circle-color': c('--bg'), 'circle-stroke-color': c('--deep'), 'circle-stroke-width': 3 } });
  lay({ id: 'optst', type: 'symbol', source: 'opts', minzoom: 10.5, layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 11, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': c('--ink'), 'text-halo-color': c('--bg'), 'text-halo-width': 1.8 } });
  const dotL = (id, v) => {
    lay({ id, type: 'circle', source: id, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3.5, 13, 7], 'circle-color': c(v), 'circle-stroke-color': c('--bg'), 'circle-stroke-width': 2 } });
    lay({ id: id + 't', type: 'symbol', source: id, minzoom: 11.5, layout: { 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 12, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': c(v), 'text-halo-color': c('--bg'), 'text-halo-width': 1.6 } });
  };
  dotL('pk', '--park'); dotL('tk', '--trk');
  if (om) {
    lay({ id: 'taps', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi', minzoom: 13.5, filter: ['in', ['get', 'subclass'], ['literal', ['drinking_water', 'toilets']]],
      layout: { 'text-field': ['match', ['get', 'subclass'], 'toilets', 'WC', 'Water'], 'text-font': font, 'text-size': 12 }, paint: { 'text-color': c('--c1'), 'text-halo-color': c('--bg'), 'text-halo-width': 2 } });
    lay({ id: 'tname', type: 'symbol', source: 'trails', minzoom: 11.5, layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'n'], 'text-font': font, 'text-size': 12 }, paint: { 'text-color': c('--c0'), 'text-halo-color': c('--bg'), 'text-halo-width': 1.8 } });
  }
  layerState(); drawRoute(); if (picked) pick(...picked);
}
const LAYERS = { 'l-trails': ['trails', 'tname'], 'l-parkrun': ['pk', 'pkt'], 'l-tracks': ['tk', 'tkt'], 'l-water': ['taps'], 'l-km': ['kms', 'kmt', 'kmw'] };
function layerState() { if (!map) return; for (const k in LAYERS) for (const id of LAYERS[k]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', $(k).checked ? 'visible' : 'none'); }
$('b-layers').onclick = () => { const h = !$('layers').hidden; $('layers').hidden = h; $('b-layers').setAttribute('aria-expanded', !h); };
$('layers').addEventListener('change', () => { layerState(); store.set('layers', Object.fromEntries(Object.keys(LAYERS).map(k => [k, $(k).checked]))); });
{ const v = store.get('layers', {}); for (const k in v) if ($(k)) $(k).checked = v[k]; }

const setData = (id, d) => { const s = map && ready && map.getSource(id); if (s) s.setData(d); };
function drawRoute() {
  if (!map || !ready) return;
  drawOthers(); drawTimes(); if (!R) { for (const s of ['route', 'hit']) setData(s, FC([])); return; }
  const t = R.fwd, runs = []; let cur = null;
  for (let i = 1; i < t.pts.length; i++) { if (!cur || cur.c !== t.cls[i]) { cur = { c: t.cls[i], pts: [t.pts[i - 1]] }; runs.push(cur); } cur.pts.push(t.pts[i]); }
  const xy = a => a.map(p => [p[0], p[1]]);
  setData('route', FC(runs.map(r => line(xy(r.pts), { c: r.c }))));
  setData('hit', FC(R.starts.map((s, k) => { const e = k + 1 < R.starts.length ? R.starts[k + 1] : t.pts.length - 1; return e > s ? line(xy(t.pts.slice(s, e + 1)), { leg: k }) : null; }).filter(Boolean)));
}
/* Arrival times on the map: kilometre marks, your stops, and any parkrun or track the route passes */
function passes() {
  if (!R.pass) { const P = R.P, st = Math.max(1, Math.floor(P.n / 900)), f = list => list.map(o => { let bd = 90, at = null; for (let i = 0; i <= P.n; i += st) { const d = dist(o.p, [P.lon[i], P.lat[i]]); if (d < bd) { bd = d; at = i * P.ds; } } return at; }); R.pass = { pk: f(PARKRUNS), tk: f(TRACKS) }; }
  return R.pass;
}
const hm = ms => clock(ms).replace('\u00a0', ' ');
function drawTimes() {
  if (!map || !ready) return;
  const on = R && SIM, L = on ? R.P.L : 0, ev = L > 60000 ? 5000 : L > 30000 ? 2000 : 1000, k = [], when = d => hm(SIM.start + timeAt(d) * 1000);
  for (let d = ev; d < L; d += ev) k.push(point([sampleAt(R.P, R.P.lon, d), sampleAt(R.P, R.P.lat, d)], { k: String(d / 1000), t: when(d), f: d % 5000 === 0 || (ev === 2000 && d % 10000 === 0) }));
  setData('kms', FC(k));
  const ps = on ? passes() : null, lab = (list, id) => FC(list.map((p, i) => point(p.p, { i, n: S.stops.some(s => !s.via && dist([s.lon, s.lat], p.p) < 150) ? '' : p.n + (ps && ps[id][i] != null ? '\n' + when(ps[id][i]) : '') })));
  setData('pk', lab(PARKRUNS, 'pk')); setData('tk', lab(TRACKS, 'tk'));
  S.stops.forEach((s, i) => { const m = marks.get(s.id), el = m && m.getElement().querySelector('.tt'); if (el) el.textContent = on && R.stopD[i] != null ? (i || S.end === 'stop' ? when(Math.max(0, R.stopD[i] - R.P.ds)) : hm(SIM.start) + ' to ' + when(L)) : ''; });
}
const pad = () => (innerWidth >= 860 ? { left: 450, right: 70, top: 50, bottom: 50 } : { left: 40, right: 60, top: 60, bottom: Math.min(innerHeight * 0.6, $('sheet').offsetHeight + 24) });
function fit(pts, o = {}) { if (!map || !pts.length) return; const b = new maplibregl.LngLatBounds(pts[0].slice(0, 2), pts[0].slice(0, 2)); pts.forEach(p => b.extend([p[0], p[1]])); if (innerWidth < 860 && $('sheet').offsetHeight > innerHeight * 0.62) detent('mid'); setTimeout(() => map.fitBounds(b, { padding: pad(), maxZoom: 15.5, duration: 600, ...o }), 30); }
/* Centre a point in the part of the map the panel doesn't cover */
function go(c, zoom, duration = 600) { if (!map) return; const q = pad(); map.easeTo({ center: c, zoom, duration, offset: [(q.left - q.right) / 2, (q.top - q.bottom) / 2] }); }
function midMap() { if (!map) return CITY; const q = pad(), k = map.getContainer(); return map.unproject([(q.left + k.clientWidth - q.right) / 2, (q.top + k.clientHeight - q.bottom) / 2]).toArray(); }
let picked = null;
function pick(src, pts) { picked = src ? [src, pts] : null; setData('pick', FC(src === 'pick' ? pts.map(l => line(l)) : [])); setData('alt', FC(src === 'alt' ? [line(pts.map(p => [p[0], p[1]]))] : [])); }
function moveDot() {
  if (!map) return; if (hoverD == null || !R) { if (dot) dot.remove(); dot = null; return; }
  const p = [sampleAt(R.P, R.P.lon, hoverD), sampleAt(R.P, R.P.lat, hoverD)];
  if (!dot) { const el = document.createElement('div'); el.className = 'mk at'; dot = new maplibregl.Marker({ element: el }).setLngLat(p).addTo(map); } else dot.setLngLat(p);
}
function drawMarkers() {
  if (!map) return; const seen = new Set();
  S.stops.forEach((s, i) => {
    seen.add(s.id); let m = marks.get(s.id);
    if (m && m.via !== s.via) { m.remove(); m = null; }
    if (!m) {
      const el = document.createElement('div'); el.className = 'mk' + (s.via ? ' via' : '');
      m = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([s.lon, s.lat]).addTo(map); m.via = s.via; marks.set(s.id, m);
      m.on('dragend', () => {
        const p = m.getLngLat(), id = s.id; if (wet([p.lng, p.lat])) { toast(WET); return drawMarkers(); }
        change(() => { const q = S.stops.find(x => x.id === id); q.lon = +p.lng.toFixed(6); q.lat = +p.lat.toFixed(6); if (!q.via) q.name = 'Point on the map'; });
        if (!s.via) nameStop(id);
      });
      el.addEventListener('click', e => {
        e.stopPropagation(); const k = S.stops.findIndex(x => x.id === s.id); if (k < 0) return;
        if (S.stops[k].via) { change(() => S.stops.splice(k, 1)); toast('Shaping point removed.'); }
        else { tab('route'); openStop = s.id; stopMeta(); }
      });
    }
    m.setLngLat([s.lon, s.lat]); if (!s.via) { const el = m.getElement(); if (!el.firstChild) el.innerHTML = '<span></span><small class="tt"></small>'; el.firstChild.textContent = letter(i); el.title = s.name; } else m.getElement().title = 'Drag to reshape, tap to remove';
  });
  for (const [id, m] of marks) if (!seen.has(id)) { m.remove(); marks.delete(id); }
}
async function nameStop(id) {
  const s = S.stops.find(x => x.id === id); if (!s) return;
  const near = TI.nearest([s.lon, s.lat], 40); let n = near && TRAILS[near.trail].n;
  if (!n) try { const j = JSON.parse((await get(`https://api.transitous.org/api/v1/reverse-geocode?place=${s.lat},${s.lon}`, {}, 8000)).text); const h = j.find(x => x.type === 'ADDRESS' && x.street) || j[0]; if (h) n = h.type === 'ADDRESS' && h.street ? [h.houseNumber, h.street].filter(Boolean).join(' ') : h.name; } catch { /* keep the plain label */ }
  const q = S.stops.find(x => x.id === id); if (n && q) { q.name = n; save(); renderStops(); }
}
function addStop(p, name, o = {}) {
  const s = mkStop(p, name), after = o.at ?? (insertAfter != null && !o.start ? S.stops.findIndex(x => x.id === insertAfter) + 1 || null : null); insertAfter = null; insertNote();
  change(() => { if (after != null) S.stops.splice(after, 0, s); else if (o.start) { if (S.stops.length > 1) S.stops[0] = s; else S.stops.unshift(s); S.stops = S.stops.filter((x, i) => i === 0 || !x.via || S.stops.length > 2); } else S.stops.push(s); });
  if (!name) nameStop(s.id); return s;
}
const wet = p => inBay(p) && !TI.nearest(p, 500), WET = 'That\u2019s in the bay. Pick a spot on land.';
function mapTap(e) {
  if (popup) { popup.remove(); popup = null; return; }
  const q = [e.lngLat.lng, e.lngLat.lat], b = [[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]];
  const has = ['pk', 'tk'].filter(l => map.getLayer(l) && map.getLayoutProperty(l, 'visibility') !== 'none'), f = has.length ? map.queryRenderedFeatures(b, { layers: has })[0] : null;
  if (f) { const o = f.layer.id === 'pk' ? PARKRUNS[f.properties.i] : TRACKS[f.properties.i]; return card(o.p, o.n, o.at, o); }
  if (wet(q)) return toast(WET);
  if (insertAfter != null) return void addStop(q);
  if (S.stops.length < 2) { addStop(q); if (S.stops.length === 1) toast('Start set. Now tap where you\u2019re heading, or open Courses for ideas.'); return; }
  const near = TI.nearest(q, 60 * 2 ** Math.max(0, 14 - map.getZoom())); card(q, near ? TRAILS[near.trail].n : 'This spot', near ? TRAILS[near.trail].km + ' km trail' : '', null, near && TRAILS[near.trail]);
}
function card(p, name, sub, place, trail) {
  const el = document.createElement('div');
  el.innerHTML = `<b>${esc(name)}</b>${esc(sub || '')}<div class="bt">${S.stops.length > 1 ? '<button data-k="ins">Insert stop</button>' : ''}<button data-k="add">${S.stops.length > 1 ? 'Add to the end' : S.stops.length ? 'Add as next stop' : 'Start here'}</button>${S.stops.length ? '<button data-k="start">Start here instead</button>' : ''}<button data-k="ideas">Find courses from here</button></div>`;
  popup = new maplibregl.Popup({ maxWidth: '280px', offset: 8 }).setLngLat(p).setDOMContent(el).addTo(map); popup.on('close', () => (popup = null));
  const r = popup.getElement().getBoundingClientRect(), low = (innerWidth < 860 ? $('sheet').getBoundingClientRect().top : innerHeight) - 10; /* keep the whole card above the panel */
  const side = innerWidth - (innerWidth < 860 ? 64 : 12), by = [r.right > side ? r.right - side : Math.min(0, r.left - 8), r.bottom > low ? r.bottom - low : Math.min(0, r.top - 8)];
  if (by[0] || by[1]) map.panBy(by, { duration: 250 });
  el.onclick = ev => { const k = ev.target.dataset.k; if (!k) return; const nm = place ? place.n : null; popup.remove(); if (k === 'ins') addStop(p, nm, { at: bestIndex(p) }); if (k === 'add') addStop(p, nm); if (k === 'start') addStop(p, nm, { start: true }); if (k === 'ideas') { ideaFrom = { p, n: nm || (trail && trail.n) || 'the spot you tapped' }; tab('ideas'); findIdeas(); } };
}
/* Drag the line: on a phone press and hold first, so a normal swipe still moves the map */
function lineDrag() {
  const begin = touch => e => {
    if (!e.features || !e.features.length || (touch && e.points.length > 1)) return;
    if (e.originalEvent.target !== map.getCanvas()) return;
    const leg = e.features[0].properties.leg, from = e.point; let mode = touch ? 'wait' : 'maybe', last = e.point, at = e.lngLat;
    e.preventDefault();
    const lift = () => { mode = 'drag'; if (navigator.vibrate) navigator.vibrate(12); const el = document.createElement('div'); el.className = 'mk ghost'; ghost = new maplibregl.Marker({ element: el }).setLngLat(at).addTo(map); map.getCanvas().style.cursor = 'grabbing'; };
    const hold = touch ? setTimeout(() => mode === 'wait' && lift(), 230) : 0;
    const move = ev => {
      if (touch && ev.points.length > 1) return end();
      const far = Math.hypot(ev.point.x - from.x, ev.point.y - from.y);
      if (mode === 'wait' && far > 9) { clearTimeout(hold); mode = 'pan'; }
      if (mode === 'maybe' && far > 4) lift();
      if (mode === 'pan') { map.panBy([last.x - ev.point.x, last.y - ev.point.y], { duration: 0 }); last = ev.point; }
      if (mode === 'drag') { at = ev.lngLat; ghost.setLngLat(at); const a = S.stops[leg], b = S.stops[(leg + 1) % S.stops.length]; setData('alt', FC([line([[a.lon, a.lat], [at.lng, at.lat], [b.lon, b.lat]])])); }
    };
    const end = ev => {
      clearTimeout(hold); map.off(touch ? 'touchmove' : 'mousemove', move); map.off(touch ? 'touchend' : 'mouseup', end); if (touch) map.off('touchcancel', end); map.getCanvas().style.cursor = '';
      if (ghost) { ghost.remove(); ghost = null; } setData('alt', FC([]));
      if (mode === 'drag' && ev) { lineDrag.t = Date.now(); mode = 'done'; if (wet([at.lng, at.lat])) return toast(WET); const v = mkStop([at.lng, at.lat], 'Shaping point', true); change(() => S.stops.splice(leg + 1, 0, v)); }
      mode = 'done';
    };
    map.on(touch ? 'touchmove' : 'mousemove', move); map.on(touch ? 'touchend' : 'mouseup', end); if (touch) map.on('touchcancel', end);
  };
  map.on('mousedown', 'hit', begin(false)); map.on('touchstart', 'hit', begin(true));
  map.on('mouseenter', 'hit', () => (map.getCanvas().style.cursor = 'grab')); map.on('mouseleave', 'hit', () => (map.getCanvas().style.cursor = ''));
}
async function initMap() {
  const fail = m => { map = null; $('mapmsg').hidden = false; $('mapmsg').textContent = m; };
  if (!window.maplibregl) return fail('The map couldn\u2019t load. Check your connection and reload. You can still plan by searching for stops.');
  try { map = new maplibregl.Map({ container: 'map', style: await mapStyle(), center: CITY, zoom: 12, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxPitch: 0 }); }
  catch { return fail('This browser can\u2019t draw the map (WebGL is off). You can still plan by searching for stops.'); }
  map.touchZoomRotate.disableRotation(); window.__map = map;
  const boot = () => { ready = true; overlays(); drawMarkers(); };
  map.on('style.load', boot); if (map.isStyleLoaded()) boot();
  map.on('click', e => { if (Date.now() - (lineDrag.t || 0) > 400) mapTap(e); }); lineDrag();
  isDark.addEventListener('change', async () => { ready = false; map.setStyle(await mapStyle()); show(); });
  if (S.stops.length) fit(S.stops.map(s => [s.lon, s.lat]), { duration: 0 }); else go(CITY, 12, 0);
}

