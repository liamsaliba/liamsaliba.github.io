/* ================= the day: one or more legs, each with its own route, mode and pace =================
   The leg being edited lives in S; the others wait here as plans. Times are minutes after midnight on DAY.date. */
const DAY = { date: isoDay(Date.now()), push: true, at: 0, legs: [] };
const copy = o => JSON.parse(JSON.stringify(o));
const curLeg = () => DAY.legs[DAY.at];
const multi = () => DAY.legs.length > 1;
const legMs = min => { const [y, m, d] = DAY.date.split('-').map(Number); return new Date(y, m - 1, d, 0, Math.floor(min), Math.round((min % 1) * 60)).getTime(); };
const toMin = ms => (ms - legMs(0)) / 60000;
const kindOf = pl => (pl.mode === 'ride' ? 'ride' : pl.pace.goal === 'pace' && pl.pace.base >= 540 ? 'walk' : 'run');
const VERB = { run: 'Run', walk: 'Walk', ride: 'Ride' };
const rate = (s, ride = S.mode === 'ride') => (ride ? (3600 / s).toFixed(1) + ' km/h' : fmtPace(s) + '/km');
const mins = m => { m = Math.round(m); const h = Math.floor(m / 60); return h ? h + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min'; };
const MODE_ICON = {
  run: '<svg viewBox="0 0 24 24"><circle cx="15" cy="4" r="1.6"/><path d="M6 11l3-3 4.5 1 2 3.5 3.5.5M12.5 9l-2 5 4 3-.5 5M10 14.5l-1.5 3-4 .5"/></svg>',
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="1.6"/><path d="M12 8l-1 6 3 3 1 5M11 14l-3 8M12 8l-4 3v3M12 8l3 4 3 1"/></svg>',
  ride: '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="16" r="3.8"/><circle cx="18.5" cy="16" r="3.8"/><path d="M5.5 16L9 8.5h6l3.5 7.5M9 8.5l4 7.5 3-7.5M7.5 8.5h3"/></svg>',
};

/* ---------- plans and where they start and end ---------- */
const planOf = () => copy({ stops: S.stops, end: S.end, mode: S.mode, opt: S.opt, pace: S.pace });
function loadPlan(pl) { const p = copy(pl); S.stops = p.stops; S.end = p.end; S.mode = p.mode || 'foot'; Object.assign(S.opt, p.opt); S.pace = p.pace; }
const endStop = pl => (pl.end === 'stop' ? pl.stops[pl.stops.length - 1] : pl.stops[0]);
const endsOf = pl => ({ a: pl.stops[0] && { ...pl.stops[0] }, b: endStop(pl) && { ...endStop(pl) } });
const sameSpot = (a, b, m = 3) => a && b && dist([a.lon, a.lat], [b.lon, b.lat]) < m;
const legTitle = pl => { const e = endStop(pl); return VERB[kindOf(pl)] + (!pl.stops.length ? '' : pl.end !== 'stop' ? ' from ' + pl.stops[0].name : pl.stops.length > 1 ? ' to ' + e.name : ' from ' + e.name); };
const newLeg = (plan, start) => ({ id: uid++, plan, start, dur: null, sum: null, len: undefined, dirty: plan.stops.length > 1 });
const storeActive = () => { const l = curLeg(); if (l) l.plan = planOf(); };
const sumOf = (pl, r, s) => { if (!packedOf.has(r.fwd)) packedOf.set(r.fwd, packTrack(r.fwd)); return { L: r.P.L, secs: s.est, up: r.P.up, down: r.P.down, line: packedOf.get(r.fwd), at: pl.stops.map((_, i) => sampleAt(r.P, s.T, Math.max(0, (r.stopD[i] || 0) - r.P.ds)) * (s.est / s.total)) }; };

/* ---------- timing ---------- */
const lenOf = l => l.dur ?? (l.sum ? l.sum.secs / 60 : 0);
const endMin = l => l.start + lenOf(l);
/* A leg can't leave before you've arrived */
function settle() { for (let i = 1; i < DAY.legs.length; i++) DAY.legs[i].start = Math.max(DAY.legs[i].start, endMin(DAY.legs[i - 1])); }
/* When a leg takes longer or shorter, later legs move with it, so the time spent at each place stays as planned */
function relen(i) {
  const l = DAY.legs[i]; if (!l.sum && l.dur == null) return settle(); /* not worked out yet */
  const now = lenOf(l), was = l.len ?? now; l.len = now;
  if (DAY.push && Math.abs(now - was) > 1e-6) for (let j = i + 1; j < DAY.legs.length; j++) DAY.legs[j].start += now - was;
  settle();
}
function moveLeg(i, start) {
  const l = DAY.legs[i], to = Math.max(i ? endMin(DAY.legs[i - 1]) : 0, start), by = to - l.start;
  for (let j = i; j < (DAY.push ? DAY.legs.length : i + 1); j++) DAY.legs[j].start += by;
  settle(); if (!multi()) S.when = { mode: 'leave', date: isoDay(legMs(to)), time: isoTime(legMs(to)) };
}
function setLen(i, m) { DAY.legs[i].dur = m; relen(i); }
/* Called whenever the leg on screen has been worked out again */
function noteLeg() {
  const l = curLeg(); if (!l) return; l.plan = planOf(); l.dirty = false;
  if (R && SIM) l.sum = sumOf(S, R, SIM); else if (S.stops.length < 2) l.sum = null;
  if (!multi() && SIM) { DAY.date = isoDay(SIM.start); l.start = toMin(SIM.start); }
  relen(DAY.at);
  const prev = DAY.legs[DAY.at - 1], next = DAY.legs[DAY.at + 1], e = endsOf(S); /* a place renamed here is renamed next door */
  if (next && sameSpot(next.plan.stops[0], e.b)) next.plan.stops[0].name = e.b.name;
  if (prev && prev.plan.end === 'stop' && sameSpot(endStop(prev.plan), e.a)) endStop(prev.plan).name = e.a.name;
}
/* Move the end of one leg and the start of the next follows */
function relink(was) {
  if (!multi() || !S.stops.length) return; const now = endsOf(S), prev = DAY.legs[DAY.at - 1], next = DAY.legs[DAY.at + 1], put = s => ({ ...s, id: uid++, via: false, pause: 0 }); let n = 0;
  if (next && was.b && sameSpot(next.plan.stops[0], was.b) && !sameSpot(now.b, was.b)) { next.plan.stops[0] = put(now.b); next.dirty = true; n++; }
  if (prev && was.a && prev.plan.end === 'stop' && prev.plan.stops.length > 1 && sameSpot(endStop(prev.plan), was.a) && !sameSpot(now.a, was.a)) { prev.plan.stops[prev.plan.stops.length - 1] = put(now.a); prev.dirty = true; n++; }
  if (n) refreshLegs();
}
/* Work out legs that aren't on screen */
let refN = 0;
async function refreshLegs() {
  const n = ++refN, live = () => n === refN;
  for (const l of [...DAY.legs]) {
    if (!l.dirty || l === curLeg()) continue;
    try {
      const out = []; for (const p of stopPairs(l.plan)) { out.push(dist(...p) < 3 ? null : await fetchTrack(p, live, false, l.plan)); if (!live()) return; }
      const j = joinTracks(out), r = j.track.pts.length > 1 ? measure(j.track, j.starts, l.plan) : null; l.sum = r ? sumOf(l.plan, r, simFor(l.plan, r)) : null; l.bad = false;
    } catch (e) { if (e instanceof Stale || !live()) return; l.bad = true; }
    l.dirty = false; const i = DAY.legs.indexOf(l); if (i >= 0) relen(i); dayShow(); saveDay();
  }
}
/* Times changed but not the route on screen */
function dayShow() { runSim(); noteLeg(); stats(); drawOthers(); drawTimes(); stopMeta(); renderLegs(); renderDay(); }
function dayChange(fn) { stopIdeas(); keep(); fn(); settle(); dayShow(); syncPace(); renderPace(); save(); refreshLegs(); }
function openLeg(i) {
  if (!DAY.legs[i] || i === DAY.at) return; stopIdeas(); storeActive(); DAY.at = i; loadPlan(DAY.legs[i].plan); showLeg();
}
function showLeg() {
  R = null; SIM = null; hoverD = null; openStop = null; insertAfter = null; pick(null); if (DAY.at && S.stops.length) $('from').value = 'start'; ideaFrom = null; syncOptions(); syncPace(); renderStops(); stats(); renderLegs(); route(); refreshLegs();
  if (S.stops.length) { const s = curLeg().sum; fit(s ? unpackTrack(s.line).pts : S.stops.map(q => [q.lon, q.lat])); } $('b-undo').disabled = !undo.length; $('b-redo').disabled = !redo.length;
}

/* ---------- undo covers the whole day ---------- */
const routeSig = pl => JSON.stringify([pl.stops.map(s => [s.lon, s.lat, s.pause]), pl.end, pl.mode, pl.opt]);
function snap() { storeActive(); return JSON.stringify({ at: DAY.at, date: DAY.date, when: S.when, legs: DAY.legs.map(l => ({ id: l.id, plan: l.plan, start: l.start, dur: l.dur })) }); }
function restore(j) {
  storeActive(); const o = JSON.parse(j), old = DAY.legs; DAY.date = o.date; S.when = o.when;
  DAY.legs = o.legs.map(n => { const e = old.find(x => x.id === n.id); if (e) n.plan.pace = e.plan.pace; const same = e && routeSig(e.plan) === routeSig(n.plan); return { ...n, sum: same ? e.sum : null, len: undefined, dirty: !same && n.plan.stops.length > 1 }; });
  DAY.at = Math.min(o.at, DAY.legs.length - 1); loadPlan(curLeg().plan); R = null; SIM = null; insertAfter = null; syncPace(); refreshLegs();
}

/* ---------- saving ---------- */
function saveDay() {
  storeActive();
  store.set('day', { date: DAY.date, push: DAY.push, at: DAY.at, when: S.when, legs: DAY.legs.map(l => ({ plan: l.plan, start: l.start, dur: l.dur, len: l.len, sum: l.sum, g: knownLegs(l.plan) })) });
}
const goodPlan = pl => { const base = { stops: [], end: 'stop', mode: 'foot', opt: { ...S.opt }, pace: copy(S.pace) }; Object.assign(base, pl, { opt: { ...base.opt, ...pl.opt }, pace: { ...base.pace, ...pl.pace } }); base.stops = (pl.stops || []).map(s => ({ ...s, id: uid++ })); return base; };
function loadDay(o) {
  DAY.date = o.date; DAY.push = o.push !== false; if (o.when) Object.assign(S.when, o.when);
  DAY.legs = o.legs.map(l => { const plan = goodPlan(l.plan); try { loadPinned(l.g, plan, true); } catch { /* routed again when needed */ } return { ...newLeg(plan, l.start), dur: l.dur ?? null, len: l.len, sum: l.sum || null, dirty: !l.sum && plan.stops.length > 1 }; });
  DAY.at = clamp(o.at || 0, 0, DAY.legs.length - 1); loadPlan(curLeg().plan);
}
/* From a link or the saved list: either one route or a whole day */
function openPacked(o) {
  const fresh = () => ({ stops: [], end: 'stop', mode: 'foot', opt: { ...S.opt }, pace: copy(S.pace) });
  if (o.D) { DAY.date = /^\d{4}-\d\d-\d\d$/.test(o.D) ? o.D : isoDay(Date.now()); DAY.legs = o.l.map(l => ({ ...newLeg(unpack(l, fresh()), +l.t || 0), dur: Number.isFinite(l.u) ? l.u : null })); }
  else DAY.legs = [newLeg(unpack(o, fresh()), toMin(Date.now()))];
  DAY.at = 0; loadPlan(curLeg().plan);
}

/* ---------- leg switcher above the numbers ---------- */
function renderLegs() {
  const el = $('legs'); el.hidden = !multi(); if (el.hidden) return;
  el.innerHTML = DAY.legs.map((l, i) => { const pl = i === DAY.at ? S : l.plan; return `<button data-i="${i}" class="${kindOf(pl)}" aria-pressed="${i === DAY.at}" aria-label="Leg ${i + 1}: ${esc(legTitle(pl))}">${MODE_ICON[kindOf(pl)]}<span>${esc(pl.stops.length > 1 || pl.end !== 'stop' ? (endStop(pl) || { name: 'Leg ' + (i + 1) }).name : 'Leg ' + (i + 1))}</span></button>`; }).join('');
  const on = el.querySelector('[aria-pressed=true]'); if (on) el.scrollLeft = on.offsetLeft - 60;
}
$('legs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) openLeg(+b.dataset.i); });

/* ---------- other legs on the map ---------- */
const lineOf = new Map();
function drawOthers() {
  if (!map || !ready) return; const ls = [], ps = [];
  if (multi()) DAY.legs.forEach((l, i) => {
    if (i === DAY.at) return; const k = kindOf(l.plan);
    if (l.sum) { if (!lineOf.has(l.sum.line)) { if (lineOf.size > 60) lineOf.clear(); lineOf.set(l.sum.line, unpackTrack(l.sum.line).pts.map(p => [p[0], p[1]])); } ls.push(line(lineOf.get(l.sum.line), { k })); }
    const f = l.sum && l.dur != null ? (l.dur * 60) / l.sum.secs : 1;
    l.plan.stops.forEach((s, q) => { if (!s.via && !S.stops.some(x => !x.via && sameSpot(x, s, 40))) ps.push(point([s.lon, s.lat], { n: s.name + (l.sum ? '\n' + hm(legMs(l.start) + l.sum.at[q] * f * 1000) : '') })); });
  });
  setData('others', FC(ls)); setData('opts', FC(ps));
}

/* ---------- calendar ---------- */
let cal = null; /* { first, ppm } while drawn */
function renderDay() {
  if ($('p-day').hidden || (cal && cal.drag)) return;
  storeActive(); const L = DAY.legs, real = L.filter(l => l.sum), box = $('cal');
  $('day-date').value = DAY.date; $('day-push').checked = DAY.push; $('day-push').closest('label').hidden = !multi(); $('day-date').closest('label').hidden = !real.length;
  $('add-back').hidden = !L.some(l => l.plan.end === 'stop' && l.plan.stops.length > 1); $('day-acts').hidden = !real.length;
  if (!real.length) { box.innerHTML = ''; cal = null; $('leg-d').innerHTML = '<div class="bt"><button data-k="route" class="use">Plan the first leg</button></div>'; $('day-n').textContent = 'Plan your first leg in the Route tab, such as a ride to the park. Then add a run, a stop and the way back here.'; return; }
  const move = L.reduce((a, l) => a + lenOf(l), 0), end = endMin(L[L.length - 1]);
  $('day-n').textContent = `${L.length === 1 ? 'One leg' : L.length + ' legs'}, ${fmtKm(real.reduce((a, l) => a + l.sum.L, 0))}, ${mins(move)} moving. Done about ${clock(legMs(end))}.`;
  const first = Math.max(0, Math.floor((L[0].start - 10) / 30) * 30), last = Math.ceil((end + 60) / 30) * 30, ppm = clamp(52 / Math.max(6, Math.min(...L.map(l => lenOf(l) || 30))), 1, clamp(1000 / (last - first), 1.2, 4));
  cal = { first, last, ppm }; let h = '';
  for (let t = Math.ceil(first / 60) * 60; t <= last; t += 60) h += `<div class="hr" style="top:${(t - first) * ppm}px"><span>${clock(legMs(t)).replace(':00', '')}</span></div>`;
  L.forEach((l, i) => { const k = kindOf(l.plan); h += `<div class="blk ${k}${i === DAY.at ? ' on' : ''}" data-i="${i}" tabindex="0" role="group"><div class="tx">${MODE_ICON[k]}<div><b>${esc(legTitle(l.plan))}</b><small></small></div></div><span class="grip" data-h="move" title="Drag to move"><i></i></span><span class="size" data-h="size" title="Drag to change how long it took"></span></div>`; if (i < L.length - 1) h += `<button class="stay" data-g="${i}"></button>`; });
  box.style.height = (last - first) * ppm + 'px'; box.innerHTML = h; placeDay(); renderLeg();
}
/* Put the blocks where their times say, without rebuilding them mid-drag */
function placeDay() {
  if (!cal) return; const { first, ppm } = cal;
  $('cal').querySelectorAll('.blk').forEach(b => {
    const i = +b.dataset.i, l = DAY.legs[i], m = lenOf(l), top = (l.start - first) * ppm, ht = Math.max(30, m * ppm - 2); b.style.top = top + 'px'; b.style.height = ht + 'px'; b.classList.toggle('thin', ht < 38); b.classList.toggle('snug', ht < 50);
    const t = `${clock(legMs(l.start)).replace(/\u00a0(am|pm)/, '')} to ${clock(legMs(l.start + m))}`, gap = i && !sameSpot(endStop(DAY.legs[i - 1].plan), l.plan.stops[0], 150);
    b.querySelector('small').textContent = ht < 38 && l.sum ? clock(legMs(l.start)) : l.bad ? 'No path found for this leg' : !l.sum ? (l.plan.stops.length > 1 ? 'Working out the route\u2026' : 'Pick where this leg goes') : `${t}, ${mins(m)}, ${fmtKm(l.sum.L)}${l.dur != null && Math.abs(l.dur - l.sum.secs / 60) >= 1 ? ` (planned ${mins(l.sum.secs / 60)})` : ''}${gap ? '. Starts somewhere else from where the last leg ended' : ''}`;
    b.setAttribute('aria-label', `Leg ${i + 1}, ${legTitle(l.plan)}, ${t}. Arrow keys move it, Shift with arrow keys changes how long it takes.`);
  });
  $('cal').querySelectorAll('.stay').forEach(b => { const i = +b.dataset.g, a = endMin(DAY.legs[i]), g = DAY.legs[i + 1].start - a, e = endStop(DAY.legs[i].plan); b.hidden = g < 1; b.style.top = (a - first) * ppm + 'px'; b.style.height = Math.max(0, g * ppm - 2) + 'px'; b.classList.toggle('thin', g * ppm < 26); b.textContent = `${mins(g)} at ${e ? e.name : 'this stop'}`; });
}
const nudge = (l, i, dm, size) => (size ? setLen(i, Math.max(1, Math.round(lenOf(l) + dm))) : moveLeg(i, Math.round((l.start + dm) / 5) * 5));
$('cal').addEventListener('pointerdown', e => {
  const h = e.target.closest('[data-h]'), b = e.target.closest('.blk'); if (!b || (!h && e.pointerType !== 'mouse') || e.button) return;
  const i = +b.dataset.i, size = h && h.dataset.h === 'size', y0 = e.clientY, s0 = $('body').scrollTop, base = DAY.legs.map(l => [l.start, l.dur, l.len]), w0 = copy(S.when); let moved = false;
  b.setPointerCapture(e.pointerId);
  const mv = ev => {
    const dy = ev.clientY - y0 + $('body').scrollTop - s0; if (!moved && Math.abs(dy) < 5) return;
    if (!moved) { moved = true; DAY.legs.forEach((l, k) => ([l.start, l.dur, l.len] = base[k])); keep(); cal.drag = true; b.classList.add('drag'); }
    DAY.legs.forEach((l, k) => ([l.start, l.dur, l.len] = base[k])); S.when = copy(w0); nudge(DAY.legs[i], i, size ? Math.round(dy / cal.ppm / 5) * 5 : dy / cal.ppm, size); placeDay();
    const r = $('body').getBoundingClientRect(); if (dy > 0 && ev.clientY > r.bottom - 40) $('body').scrollTop += 6; if (dy < 0 && ev.clientY < r.top + 40) $('body').scrollTop -= 6;
  };
  const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up); if (moved) { cal.drag = false; $('cal').dataset.t = Date.now(); syncPace(); repace(); } };
  b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
});
$('cal').addEventListener('click', e => {
  if (Date.now() - (+$('cal').dataset.t || 0) < 300) return; const g = e.target.closest('.stay'), b = e.target.closest('.blk');
  if (g) { openLeg(+g.dataset.g); renderDay(); const f = $('d-stay'); if (f) { f.focus(); f.select(); } } else if (b) { openLeg(+b.dataset.i); renderDay(); $('leg-d').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
});
$('cal').addEventListener('keydown', e => {
  const b = e.target.closest('.blk'), d = { ArrowUp: -5, ArrowDown: 5 }[e.key]; if (!b) return; const i = +b.dataset.i;
  if (e.key === 'Enter') { openLeg(i); renderDay(); } if (!d) return; e.preventDefault(); dayChange(() => nudge(DAY.legs[i], i, d, e.shiftKey)); const n = $('cal').querySelector(`.blk[data-i="${i}"]`); if (n) n.focus();
});
$('day-push').onchange = e => { DAY.push = e.target.checked; save(); };
$('day-date').onchange = e => { if (!e.target.value) return; dayChange(() => { DAY.date = e.target.value; if (!multi()) S.when = { mode: 'leave', date: DAY.date, time: isoTime(legMs(curLeg().start)) }; }); };

/* ---------- the chosen leg, under the calendar ---------- */
const hmm = m => { m = Math.round(m); return Math.floor(m / 60) + ':' + pad2(m % 60); };
const parseMin = v => { const m = /^\s*(\d{1,3})(?::([0-5]?\d))?\s*$/.exec(v); return !m ? null : m[2] != null ? +m[1] * 60 + +m[2] : +m[1]; };
function renderLeg() {
  const i = DAY.at, l = curLeg(), next = DAY.legs[i + 1], e = endStop(S); if ($('leg-d').contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  if (!l.sum) { $('leg-d').innerHTML = `<h2>${esc(legTitle(S))}</h2><div class="bt"><button data-k="route" class="use">Pick where it goes</button>${multi() ? '<button data-k="del" class="warn">Delete leg</button>' : ''}</div>`; return; }
  $('leg-d').innerHTML = `<h2>${multi() ? `Leg ${i + 1}: ` : ''}${esc(legTitle(S))}</h2><div class="three"><label>Leaves<input type="time" id="d-start" value="${isoTime(legMs(l.start))}"></label><label>Takes (h:mm)<input id="d-len" inputmode="numeric" value="${hmm(lenOf(l))}"></label>${next ? `<label>Then stay (min)<input id="d-stay" inputmode="numeric" value="${Math.round(next.start - endMin(l))}"></label>` : ''}</div>
    ${l.dur != null ? `<p class="note">You set this leg\u2019s time yourself. The estimate is ${mins(l.sum.secs / 60)}.</p>` : ''}
    <div class="bt"><button data-k="go">Leaving now</button><button data-k="done">Just arrived${e && S.end === 'stop' ? '' : ' back'}</button>${l.dur != null ? '<button data-k="est">Use the estimate</button>' : ''}<button data-k="route">Edit route</button><button data-k="pace">Edit pace</button>${multi() ? '<button data-k="del" class="warn">Delete leg</button>' : ''}</div>`;
}
$('leg-d').addEventListener('change', e => {
  const i = DAY.at, l = curLeg(), id = e.target.id, v = e.target.value, bad = () => e.target.setAttribute('aria-invalid', true); e.target.blur();
  if (id === 'd-start') { const m = /^(\d\d):(\d\d)/.exec(v); if (!m) return bad(); const day = Math.floor(l.start / 1440) * 1440; dayChange(() => moveLeg(i, day + +m[1] * 60 + +m[2])); }
  if (id === 'd-len') { const m = parseMin(v); if (!m) return bad(); dayChange(() => setLen(i, m)); }
  if (id === 'd-stay') { const m = parseMin(v); if (m == null) return bad(); dayChange(() => { const was = DAY.push; DAY.push = true; moveLeg(i + 1, endMin(l) + m); DAY.push = was; }); }
});
$('leg-d').addEventListener('click', e => {
  const k = e.target.dataset.k, i = DAY.at, l = curLeg(); if (!k) return; const now = toMin(Date.now());
  if (k === 'route' || k === 'pace') return tab(k); if (k === 'est') return dayChange(() => setLen(i, null));
  if (k === 'go') { if (Math.abs(now - l.start) > 1440) return toast('This plan is for another day. Change the date first.'); return dayChange(() => moveLeg(i, Math.floor(now))); }
  if (k === 'done') { const m = Math.round(now - l.start); if (m < 1 || m > 1440) return toast(`This leg leaves at ${clockDay(legMs(l.start))}, so it can\u2019t have finished yet.`); return dayChange(() => setLen(i, m)); }
  if (k === 'del') dropLeg(i);
});
function dropLeg(i) { stopIdeas(); keep(); DAY.legs.splice(i, 1); DAY.at = Math.max(0, i - 1); loadPlan(curLeg().plan); if (!multi()) S.when = { mode: 'leave', date: isoDay(legMs(curLeg().start)), time: isoTime(legMs(curLeg().start)) }; showLeg(); renderDay(); save(); toast('Leg deleted. Undo brings it back.'); }
function addLeg(mode) {
  storeActive(); const last = DAY.legs[DAY.legs.length - 1]; if (!last.sum) return toast('Give the last leg a start and an end first.');
  stopIdeas(); keep(); const e = endStop(last.plan), pl = copy(last.plan); Object.assign(pl, { stops: [{ ...e, id: uid++, via: false, pause: 0 }], end: 'stop', mode }); pl.pace.over = {}; pl.pace.goal = 'pace';
  if (mode === 'foot' && pl.pace.base >= 540) pl.pace.base = EFF.foot[1][1];
  DAY.legs.push(newLeg(pl, Math.ceil((endMin(last) + 30) / 5) * 5)); DAY.at = DAY.legs.length - 1; loadPlan(pl); showLeg(); tab('route'); save();
  toast(`Leg ${DAY.legs.length} starts at ${e.name}. Pick where it goes, or open Courses for a loop from there.`, 6000);
}
$('add-foot').onclick = () => addLeg('foot'); $('add-ride').onclick = () => addLeg('ride');
$('add-back').onclick = () => {
  storeActive(); const L = DAY.legs, last = L[L.length - 1]; if (!last.sum) return toast('Give the last leg a start and an end first.');
  if (multi() && sameSpot(endStop(last.plan), L[0].plan.stops[0], 150)) return toast('This day already finishes where it started.');
  dayChange(() => { let t = Math.ceil((endMin(last) + 30) / 5) * 5; for (const l of [...L].reverse()) { if (l.plan.end !== 'stop' || l.plan.stops.length < 2) continue; const p = copy(l.plan); p.stops.reverse(); p.stops.forEach(s => { s.id = uid++; s.pause = 0; }); p.pace.over = {}; const n = newLeg(p, t); n.len = lenOf(l); DAY.legs.push(n); t += n.len; } });
};
function renderDays() { const a = store.get('days', []); $('days').innerHTML = a.length ? '<h2>Saved days</h2><ul>' + a.map((r, i) => `<li><button data-i="${i}">${esc(r.n)}<small>${esc(r.d)}</small></button><button data-x="${i}" aria-label="Delete ${esc(r.n)}">${IC.x}</button></li>`).join('') + '</ul>' : ''; }
$('day-save').onclick = () => { storeActive(); const a = store.get('days', []), L = DAY.legs.filter(l => l.sum); a.unshift({ n: [L[0].plan.stops[0].name, ...L.map(l => endStop(l.plan).name)].filter((x, i, q) => x !== q[i - 1]).join(', '), d: `${dayFmt.format(legMs(0))}, ${fmtKm(L.reduce((s, l) => s + l.sum.L, 0))}`, r: packAll() }); toast(store.set('days', a.slice(0, 40)) ? 'Day saved on this device.' : 'This browser is blocking storage, so the day wasn\u2019t saved. Copy the link instead.'); renderDays(); };
$('days').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; const a = store.get('days', []); if (b.dataset.x) { a.splice(+b.dataset.x, 1); store.set('days', a); return renderDays(); } stopIdeas(); keep(); openPacked(a[+b.dataset.i].r); showLeg(); renderDay(); save(); });
$('day-share').onclick = () => $('b-share').click();
$('day-new').onclick = () => { stopIdeas(); keep(); const pl = planOf(); Object.assign(pl, { stops: [], end: 'stop' }); pl.pace.over = {}; DAY.legs = [newLeg(pl, toMin(Date.now()))]; DAY.at = 0; S.when = { mode: 'now', date: '', time: '' }; loadPlan(pl); showLeg(); renderDay(); save(); toast('Day cleared. Undo brings it back.'); };
