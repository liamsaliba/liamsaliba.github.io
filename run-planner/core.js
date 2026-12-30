/* Route maths: no DOM, no map, so it can be tested in Node. Points are [lon, lat, elevation]. */
const RAD = Math.PI / 180;
const dist = (a, b) => {
  const x = (b[0] - a[0]) * RAD * Math.cos(((a[1] + b[1]) / 2) * RAD), y = (b[1] - a[1]) * RAD;
  return 6371008.8 * Math.hypot(x, y);
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/* Point `m` metres from p on a compass bearing */
const offset = (p, m, bearing) => {
  const d = m / 111195, r = bearing * RAD;
  return [p[0] + (d * Math.sin(r)) / Math.cos(p[1] * RAD), p[1] + d * Math.cos(r)];
};

/* ---------- baked trail shapes ---------- */
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ALPHA_I = Object.fromEntries([...ALPHA].map((c, i) => [c, i]));
function decodeLine(s) {
  let i = 0, la = -756000, lo = 2900000;
  const out = [], next = () => {
    let v = 0, k = 0, d;
    do { d = ALPHA_I[s[i++]]; v |= (d & 31) << k; k += 5; } while (d > 31);
    return v & 1 ? -(v + 1) / 2 : v / 2;
  };
  while (i < s.length) { la += next(); lo += next(); out.push([+(lo * 5e-5).toFixed(5), +(la * 5e-5).toFixed(5)]); }
  return out;
}

function encodeNum(v) { v = v < 0 ? -2 * v - 1 : 2 * v; let s = ''; while (v > 31) { s += ALPHA[32 | (v & 31)]; v = Math.floor(v / 32); } return s + ALPHA[v]; }

/* ---------- tracks ----------
   A track is {pts, cls, srf, lit, sig}. cls/srf/lit describe the edge *arriving* at each point
   (index 0 is a placeholder), sig marks points that are traffic lights. */
const CLS = { trail: 0, foot: 1, quiet: 2, busy: 3, unknown: 4 };
const emptyTrack = () => ({ pts: [], cls: [], srf: [], lit: [], sig: [] });
function pushPt(t, p, c = 4, s = 0, l = 0, g = 0) { t.pts.push(p); t.cls.push(c); t.srf.push(s); t.lit.push(l); t.sig.push(g); }
function copyPt(t, from, i) { pushPt(t, from.pts[i], from.cls[i], from.srf[i], from.lit[i], from.sig[i]); }
const trackLen = t => { let L = 0; for (let i = 1; i < t.pts.length; i++) L += dist(t.pts[i - 1], t.pts[i]); return L; };
function cumDist(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i])); return c; }
function sliceTrack(t, a, b) { const o = emptyTrack(); for (let i = a; i <= b; i++) copyPt(o, t, i); return o; }
function reverseTrack(t) {
  const o = emptyTrack(), n = t.pts.length;
  for (let i = n - 1; i >= 0; i--) { const e = i + 1 < n ? i + 1 : i; pushPt(o, t.pts[i], t.cls[e], t.srf[e], t.lit[e], t.sig[i]); }
  return o;
}
function joinTracks(list) {
  const o = emptyTrack(), starts = [];
  for (const t of list) {
    if (!t || !t.pts.length) { starts.push(Math.max(0, o.pts.length - 1)); continue; }
    const same = o.pts.length && dist(o.pts[o.pts.length - 1], t.pts[0]) < 0.5;
    starts.push(same ? o.pts.length - 1 : o.pts.length);
    for (let i = same ? 1 : 0; i < t.pts.length; i++) copyPt(o, t, i);
  }
  return { track: o, starts };
}
/* Remove little out-and-back spurs that appear when a shaping point sits just off the path */
function despur(t) {
  const o = emptyTrack();
  const pop = () => { for (const k of ['pts', 'cls', 'srf', 'lit', 'sig']) o[k].pop(); };
  for (let i = 0; i < t.pts.length; i++) {
    const n = o.pts.length;
    if (n && dist(o.pts[n - 1], t.pts[i]) < 0.5) continue;
    if (n > 1 && dist(o.pts[n - 2], t.pts[i]) < 2) { pop(); continue; }
    copyPt(o, t, i);
  }
  return o;
}
/* Cut a track at exactly `m` metres */
function trimTrack(t, m) {
  const o = emptyTrack(); let L = 0;
  copyPt(o, t, 0);
  for (let i = 1; i < t.pts.length; i++) {
    const a = t.pts[i - 1], b = t.pts[i], d = dist(a, b);
    if (L + d >= m) {
      const f = d ? (m - L) / d : 0, e = a[2] == null || b[2] == null ? null : a[2] + (b[2] - a[2]) * f;
      pushPt(o, [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, e], t.cls[i], t.srf[i], t.lit[i], 0);
      return o;
    }
    L += d; copyPt(o, t, i);
  }
  return o;
}

/* Small text form of a track, for saved routes and links. Drops points that change the line by under 2 m or the height by under 1 m. */
function packTrack(t) {
  const n = t.pts.length, keep = new Uint8Array(n), k = Math.cos(t.pts[0][1] * RAD) * 111195, code = i => t.cls[i] + 5 * (t.srf[i] + 3 * (t.lit[i] + 3 * t.sig[i]));
  keep[0] = keep[n - 1] = 1; for (let i = 1; i < n - 1; i++) if (t.sig[i] || code(i) !== code(i + 1)) keep[i] = 1;
  const cut = (a, b) => {
    const A = t.pts[a], B = t.pts[b], dx = (B[0] - A[0]) * k, dy = (B[1] - A[1]) * 111195, L2 = dx * dx + dy * dy; let m = 1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const P = t.pts[i], x = (P[0] - A[0]) * k, y = (P[1] - A[1]) * 111195, f = L2 ? clamp((x * dx + y * dy) / L2, 0, 1) : 0;
      const e = Math.max(Math.hypot(x - f * dx, y - f * dy) / 2, A[2] == null || P[2] == null || B[2] == null ? 0 : Math.abs(P[2] - A[2] - f * (B[2] - A[2]))); if (e > m) { m = e; mi = i; }
    }
    if (mi > 0) { keep[mi] = 1; cut(a, mi); cut(mi, b); }
  };
  for (let i = 1, a = 0; i < n; i++) if (keep[i]) { const b = i; cut(a, b); a = b; }
  let s = t.pts[0][2] == null ? 'n' : 'e', la = 0, lo = 0, el = 0, co = 0;
  for (let i = 0; i < n; i++) if (keep[i]) { const y = Math.round(t.pts[i][1] * 1e5), x = Math.round(t.pts[i][0] * 1e5), h = Math.round((t.pts[i][2] || 0) * 2), c = code(i); s += encodeNum(y - la) + encodeNum(x - lo) + encodeNum(h - el) + encodeNum(c - co); la = y; lo = x; el = h; co = c; }
  return s;
}
function unpackTrack(s) {
  const t = emptyTrack(), has = s[0] === 'e'; let i = 1, la = 0, lo = 0, el = 0, co = 0;
  const next = () => { let v = 0, m = 1, d; do { d = ALPHA_I[s[i++]]; if (d === undefined) throw new Error('damaged route'); v += (d & 31) * m; m *= 32; } while (d > 31); return v % 2 ? -(v + 1) / 2 : v / 2; };
  while (i < s.length) { la += next(); lo += next(); el += next(); co += next(); const q = Math.floor(co / 5); pushPt(t, [lo / 1e5, la / 1e5, has ? el / 2 : null], co % 5, q % 3, Math.floor(q / 3) % 3, Math.floor(q / 9)); }
  return t;
}

/* ---------- reading routing replies ---------- */
const SEALED = /^(asphalt|concrete|paved|paving_stones|sett|concrete:.*|chipseal|bricks?|wood|metal|tartan|rubber)$/;
function classify(tags) {
  const t = {};
  for (const kv of (tags || '').split(' ')) { const i = kv.indexOf('='); if (i > 0) t[kv.slice(0, i)] = kv.slice(i + 1); }
  const h = t.highway || '';
  let c = 4;
  if (/^(path|track|cycleway|pedestrian|bridleway|steps|corridor)$/.test(h)) c = 0;
  else if (h === 'footway') c = /^(sidewalk|crossing|traffic_island)$/.test(t.footway || '') ? 1 : 0;
  else if (/^(residential|living_street|service|unclassified|road)$/.test(h)) c = 2;
  else if (/^(tertiary|secondary|primary|trunk)/.test(h)) c = 3;
  return { c, s: !t.surface ? 0 : SEALED.test(t.surface) ? 1 : 2, l: t.lit === 'no' ? 2 : t.lit ? 1 : 0 };
}
function parseBrouter(j) {
  const f = j.features[0], C = f.geometry.coordinates, M = f.properties.messages || [], H = M[0] || [];
  const iX = H.indexOf('Longitude'), iY = H.indexOf('Latitude'), iW = H.indexOf('WayTags'), iN = H.indexOf('NodeTags');
  const t = emptyTrack();
  for (const c of C) pushPt(t, [c[0], c[1], c[2] == null ? null : c[2]]);
  let at = 0;
  for (const row of M.slice(1)) {
    const x = +row[iX], y = +row[iY];
    let k = -1;
    for (let i = at + 1; i < C.length; i++) if (Math.round(C[i][0] * 1e6) === x && Math.round(C[i][1] * 1e6) === y) { k = i; break; }
    if (k < 0) continue;
    const q = classify(row[iW]);
    for (let i = at + 1; i <= k; i++) { t.cls[i] = q.c; t.srf[i] = q.s; t.lit[i] = q.l; }
    if (/traffic_signals/.test(row[iN] || '')) t.sig[k] = 1;
    at = k;
  }
  return t;
}
function decodePolyline6(s) {
  let i = 0, la = 0, lo = 0; const out = [];
  const next = () => { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { la += next(); lo += next(); out.push([lo / 1e6, la / 1e6]); }
  return out;
}

/* ---------- elevation ---------- */
const STEP = 20;
/* Even 20 m samples with smoothed height and gradient. Raw height data is too jumpy to pace from. */
function profile(track, sigmaM = 60) {
  const cum = cumDist(track.pts), L = cum[cum.length - 1] || 0, n = Math.max(1, Math.ceil(L / STEP)), ds = L / n;
  const e = new Float64Array(n + 1), cls = new Uint8Array(n + 1), lon = new Float64Array(n + 1), lat = new Float64Array(n + 1);
  let j = 0, hasEle = track.pts.some(p => p[2] != null);
  for (let i = 0; i <= n; i++) {
    const d = i * ds;
    while (j < cum.length - 2 && cum[j + 1] < d) j++;
    const a = track.pts[j], b = track.pts[Math.min(j + 1, track.pts.length - 1)], w = cum[j + 1] - cum[j], f = w ? clamp((d - cum[j]) / w, 0, 1) : 0;
    lon[i] = a[0] + (b[0] - a[0]) * f; lat[i] = a[1] + (b[1] - a[1]) * f;
    e[i] = hasEle ? (a[2] ?? 0) + ((b[2] ?? 0) - (a[2] ?? 0)) * f : 0;
    cls[i] = track.cls[Math.min(j + 1, track.cls.length - 1)] ?? 4;
  }
  const w = Math.ceil((2.5 * sigmaM) / STEP), sm = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    let s = 0, k = 0;
    for (let q = -w; q <= w; q++) { const m = i + q; if (m < 0 || m > n) continue; const g = Math.exp(-0.5 * ((q * STEP) / sigmaM) ** 2); s += e[m] * g; k += g; }
    sm[i] = s / k;
  }
  const gr = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) gr[i + 1] = ds ? clamp((sm[i + 1] - sm[i]) / ds, -0.3, 0.3) : 0;
  return { L, n, ds, e: sm, g: gr, cls, lon, lat, hasEle, ...climb(sm) };
}
function climb(e, th = 1.5) {
  let ref = e[0], up = 0, down = 0;
  for (const v of e) { if (v - ref >= th) { up += v - ref; ref = v; } else if (ref - v >= th) { down += ref - v; ref = v; } }
  return { up, down };
}
/* How much slower (or faster) the same effort is on a slope. 5% up is about 20% slower, 5% down about 10%
   quicker, and very steep descents stop helping. Close to published grade-adjusted pace curves. */
function hillFactor(g, strength = 1) {
  const f = g >= 0 ? 1 + 3.2 * g + 14 * g * g : 1 + 2.667 * g + 14.8 * g * g;
  return Math.max(0.5, 1 + (f - 1) * strength);
}

/* Cycling: hold the same power on a slope, slowing to walking speed at worst, with a cap on descents */
const RIDE_TABLES = new Map();
function rideFactor(g, pace) {
  const key = Math.round(pace); let t = RIDE_TABLES.get(key);
  if (!t) {
    const v0 = 1000 / key, k = 0.27, w = 85 * 9.81, power = v0 * (w * 0.006 + k * v0 * v0), top = Math.max(v0, Math.min(v0 * 1.7, 12.5)); t = [];
    for (let i = 0; i <= 120; i++) {
      const s = 0.006 + (i - 60) * 0.005; let lo = 1.4, hi = top;
      for (let n = 0; n < 30; n++) { const v = (lo + hi) / 2; v * (w * s + k * v * v) < power ? (lo = v) : (hi = v); }
      t.push(v0 / ((lo + hi) / 2));
    }
    RIDE_TABLES.set(key, t);
  }
  const x = clamp(g / 0.005 + 60, 0, 120), i = Math.min(119, Math.floor(x)); return t[i] + (t[i + 1] - t[i]) * (x - i);
}

/* ---------- pace strategies ----------
   Each returns a function (metres along route, seconds running) -> flat-ground pace in s/km. */
const PLANS = {
  even: { name: 'Even', about: 'Same flat-ground pace all the way.' },
  negative: { name: 'Negative split', about: 'Starts easier and speeds up steadily.' },
  positive: { name: 'Positive split', about: 'Starts quicker and eases off, for planning around a fade.' },
  progression: { name: 'Progression', about: 'Equal stages, each quicker than the last.' },
  finish: { name: 'Fast finish', about: 'Steady, then a quicker last stretch.' },
  runwalk: { name: 'Run and walk', about: 'Timed run and walk breaks from the start.' },
  intervals: { name: 'Intervals', about: 'Warm-up, repeats with recovery, then cool-down.' },
};
const PLAN_DEFAULTS = {
  even: {}, negative: { split: 3 }, positive: { split: 5 }, progression: { stages: 4, spread: 45 },
  finish: { km: 3, quicker: 40 }, runwalk: { run: 9, walk: 1, walkPace: 660 },
  intervals: { warm: 2, reps: 6, rep: 800, quicker: 75, rec: 400, slower: 60 },
};
function makePacer(type, p, base, L, over = {}, quickest = 120) {
  let f;
  if (type === 'negative' || type === 'positive') {
    const k = ((type === 'negative' ? 1 : -1) * 2 * p.split) / 100;
    f = d => base * (1 + k * (0.5 - d / (L || 1)));
  } else if (type === 'progression') {
    const n = Math.max(2, p.stages);
    f = d => base + p.spread * (0.5 - Math.min(n - 1, Math.floor((d / (L || 1)) * n)) / (n - 1));
  } else if (type === 'finish') f = d => (d >= L - p.km * 1000 ? base - p.quicker : base);
  else if (type === 'runwalk') {
    const cyc = (p.run + p.walk) * 60;
    f = (d, t) => (t % cyc < p.run * 60 ? base : p.walkPace);
  } else if (type === 'intervals') {
    const w = p.warm * 1000, c = p.rep + p.rec;
    f = d => {
      const x = d - w;
      if (x < 0 || x >= p.reps * c - p.rec) return base;
      return x % c < p.rep ? base - p.quicker : base + p.slower;
    };
  } else f = () => base;
  return (d, t) => Math.max(quickest, over[Math.floor(d / 1000)] ?? f(d, t));
}
/* Walk along the profile adding up time. Returns elapsed seconds at each sample, including stops and lights. */
function simulate(P, pacer, { hills = 1, pauses = [], lights = [], lightWait = 0, ride = false } = {}) {
  const T = new Float64Array(P.n + 1), M = new Float64Array(P.n + 1), pace = new Float64Array(P.n + 1);
  const ev = [...pauses.map(x => [x.d, x.s]), ...(lightWait ? lights.map(d => [d, lightWait]) : [])].filter(x => x[1] > 0).sort((a, b) => a[0] - b[0]);
  let run = 0, wait = 0, k = 0;
  while (k < ev.length && ev[k][0] <= 0) wait += ev[k++][1];
  T[0] = wait;
  for (let i = 1; i <= P.n; i++) {
    const flat = pacer((i - 0.5) * P.ds, run), v = flat * (ride ? 1 + (rideFactor(P.g[i], flat) - 1) * hills : hillFactor(P.g[i], hills));
    pace[i] = v; run += (v * P.ds) / 1000;
    while (k < ev.length && ev[k][0] <= i * P.ds + 1e-6) wait += ev[k++][1];
    T[i] = run + wait; M[i] = run;
  }
  pace[0] = pace[1] || 0;
  return { T, M, pace, moving: run, waiting: wait, total: run + wait };
}
/* Base pace that makes the whole run, hills and stops included, take `target` seconds */
function solveBase(target, build, lo = 120, hi = 1500) {
  if (build(lo) > target) return null;
  if (build(hi) < target) return null;
  for (let i = 0; i < 26; i++) { const m = (lo + hi) / 2; build(m) < target ? (lo = m) : (hi = m); }
  return (lo + hi) / 2;
}
const sampleAt = (P, arr, d) => { const f = clamp(d / (P.ds || 1), 0, P.n), i = Math.min(P.n - 1, Math.floor(f)); return P.n ? arr[i] + (arr[i + 1] - arr[i]) * (f - i) : arr[0]; };
function kmSplits(P, sim, step = 1000) {
  const rows = [];
  for (let a = 0; a < P.L - 1; a += step) {
    const b = Math.min(P.L, a + step), t0 = sampleAt(P, sim.M, a), t1 = sampleAt(P, sim.M, b);
    rows.push({ km: a / 1000, len: b - a, secs: t1 - t0, pace: ((t1 - t0) / (b - a)) * 1000, end: sampleAt(P, sim.T, b), rise: sampleAt(P, P.e, b) - sampleAt(P, P.e, a) });
  }
  return rows;
}
function mix(track) {
  const m = [0, 0, 0, 0, 0], s = [0, 0, 0], l = [0, 0, 0]; let L = 0, lights = 0, last = -1e9; const at = [];
  for (let i = 1; i < track.pts.length; i++) {
    const d = dist(track.pts[i - 1], track.pts[i]);
    L += d; m[track.cls[i]] += d; s[track.srf[i]] += d; l[track.lit[i]] += d;
    if (track.sig[i] && L - last > 40) { lights++; at.push(L); last = L; }
  }
  return { L, cls: m, srf: s, lit: l, lights, lightsAt: at };
}

/* ---------- suggested courses ---------- */
/* Rough outline of Port Phillip, to keep loop points out of the water */
const BAY = [[144.905, -37.866], [144.872, -37.868], [144.83, -37.874], [144.80, -37.897], [144.795, -37.93], [144.74, -37.965], [144.69, -37.98], [144.60, -38.02], [144.50, -38.07], [144.42, -38.10], [144.38, -38.14], [144.46, -38.17], [144.62, -38.12], [144.71, -38.14], [144.72, -38.22], [144.66, -38.28], [144.72, -38.315], [144.82, -38.355], [144.90, -38.352], [144.95, -38.32], [145.02, -38.22], [145.07, -38.17], [145.117, -38.14], [145.12, -38.08], [145.08, -38.01], [145.03, -37.985], [145.004, -37.955], [144.985, -37.915], [144.972, -37.87], [144.955, -37.852], [144.93, -37.845], [144.915, -37.852]];
function inBay(p) {
  let c = false;
  for (let i = 0, j = BAY.length - 1; i < BAY.length; j = i++) {
    const a = BAY[i], b = BAY[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
/* Grid of trail points every ~60 m for "what trail am I on" and "nearest trail" */
function trailIndex(trails) {
  const cells = new Map(), pts = [], key = (x, y) => x + ',' + y, S = 0.004;
  trails.forEach((t, ti) => t.lines.forEach(line => {
    for (let i = 1; i < line.length; i++) {
      const n = Math.max(1, Math.round(dist(line[i - 1], line[i]) / 60));
      for (let q = 0; q < n; q++) pts.push([line[i - 1][0] + ((line[i][0] - line[i - 1][0]) * q) / n, line[i - 1][1] + ((line[i][1] - line[i - 1][1]) * q) / n, ti]);
    }
  }));
  pts.forEach((p, i) => { const k = key(Math.floor(p[0] / S), Math.floor(p[1] / S)); (cells.get(k) || cells.set(k, []).get(k)).push(i); });
  return {
    nearest(p, maxM) {
      let best = null, bd = maxM; const r = Math.ceil(maxM / 350), cx = Math.floor(p[0] / S), cy = Math.floor(p[1] / S);
      for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (const i of cells.get(key(x, y)) || []) { const d = dist(p, pts[i]); if (d < bd) { bd = d; best = pts[i]; } }
      return best && { p: [best[0], best[1]], trail: best[2], d: bd };
    },
    names(track) {
      const c = cumDist(track.pts), L = c[c.length - 1], hits = new Map(); let j = 0, n = 0;
      for (let d = 60; d < L; d += 120) {
        while (j < c.length - 2 && c[j + 1] < d) j++;
        n++; const h = this.nearest(track.pts[j], 45);
        if (h) hits.set(h.trail, (hits.get(h.trail) || 0) + 1);
      }
      return [...hits].map(([t, k]) => ({ t, share: k / Math.max(1, n) })).sort((a, b) => b.share - a.share);
    },
  };
}
/* Points round a circle that starts and ends at `start`, nudged onto nearby trails */
function loopVias(start, metres, bearing, clockwise, index) {
  const r = metres / 1.3 / (2 * Math.PI), centre = offset(start, r, bearing), k = metres > 18000 ? 4 : 3, out = [];
  for (let i = 1; i <= k; i++) {
    const a = bearing + 180 + ((clockwise ? 1 : -1) * 360 * i) / (k + 1);
    let p = offset(centre, r, a);
    const near = index.nearest(p, inBay(p) ? Math.max(1500, r) : clamp(r * 0.45, 200, 1600));
    if (near && !out.some(q => dist(q, near.p) < r * 0.5) && dist(start, near.p) > r * 0.5) p = near.p;
    else if (inBay(p)) continue;
    out.push(p);
  }
  return out;
}
/* Share of a course that goes back over itself */
function repeatShare(track) {
  const c = cumDist(track.pts), L = c[c.length - 1], pts = []; let j = 0;
  for (let d = 0; d < L; d += 40) { while (j < c.length - 2 && c[j + 1] < d) j++; const w = c[j + 1] - c[j] || 1, f = (d - c[j]) / w; pts.push([track.pts[j][0] + (track.pts[j + 1][0] - track.pts[j][0]) * f, track.pts[j][1] + (track.pts[j + 1][1] - track.pts[j][1]) * f]); }
  const S = 0.0005, g = new Map();
  pts.forEach((p, i) => { const k = Math.floor(p[0] / S) + ',' + Math.floor(p[1] / S); (g.get(k) || g.set(k, []).get(k)).push(i); });
  let rep = 0;
  pts.forEach((p, i) => {
    const cx = Math.floor(p[0] / S), cy = Math.floor(p[1] / S);
    for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const q of g.get(x + ',' + y) || []) if (Math.abs(q - i) > 6 && Math.abs(q - i) < pts.length - 7 && dist(p, pts[q]) < 25) { rep++; return; }
  });
  return pts.length ? rep / pts.length : 0;
}
/* Where a baked line passes closest to p */
function nearestOnLine(line, p) {
  let bi = 0, bd = 1e12;
  const k = Math.cos(p[1] * RAD); let bp = line[0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], ax = (a[0] - p[0]) * k, ay = a[1] - p[1], dx = (b[0] - a[0]) * k, dy = b[1] - a[1], L2 = dx * dx + dy * dy;
    const f = L2 ? clamp(-(ax * dx + ay * dy) / L2, 0, 1) : 0, q = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], d = dist(p, q);
    if (d < bd) { bd = d; bi = i - 1 + f; bp = q; }
  }
  return { i: bi, d: bd, p: bp };
}
/* Point `m` metres along a line from fractional index i, in direction dir. Null when the line runs out. */
function alongLine(line, i, dir, m) {
  const fl = Math.floor(i), f = i - fl, a = line[fl], b = line[Math.min(line.length - 1, fl + 1)];
  let cur = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], left = m;
  for (let k = dir > 0 ? fl + 1 : f > 0 ? fl : fl - 1; k >= 0 && k < line.length; k += dir) {
    const d = dist(cur, line[k]);
    if (d >= left) { const g = left / (d || 1); return [cur[0] + (line[k][0] - cur[0]) * g, cur[1] + (line[k][1] - cur[1]) * g]; }
    left -= d; cur = line[k];
  }
  return null;
}

/* ---------- formats ---------- */
const pad2 = n => String(n).padStart(2, '0');
const fmtPace = s => { s = Math.round(s); return Math.floor(s / 60) + ':' + pad2(s % 60); };
const fmtDur = s => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? h + ':' + pad2(m) + ':' + pad2(s % 60) : m + ':' + pad2(s % 60); };
const parsePace = s => { const m = /^\s*(\d{1,2})[:.](\d{1,2})\s*$/.exec(s) || /^\s*(\d{1,2})()\s*$/.exec(s); if (!m) return null; const v = +m[1] * 60 + (+m[2] || 0); return +m[2] < 60 && v >= 120 && v <= 1500 ? v : null; };
const parseDur = s => { const p = String(s).trim().split(':').map(Number); if (p.some(x => !Number.isFinite(x) || x < 0) || p.length < 2 || p.length > 3 || p.slice(1).some(x => x > 59)) return null; return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] < 10 ? p[0] * 3600 + p[1] * 60 : p[0] * 60 + p[1]; };
const fmtKm = m => (m < 99950 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + ' km';
const escXml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toGpx(name, track, stops, times, startMs, type = 'running') {
  const c = cumDist(track.pts);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Melbourne Run Planner" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${escXml(name)}</name></metadata>\n`
    + stops.map(s => `<wpt lat="${s.lat.toFixed(6)}" lon="${s.lon.toFixed(6)}"><name>${escXml(s.name)}</name></wpt>`).join('\n')
    + `\n<trk><name>${escXml(name)}</name><type>${type}</type><trkseg>\n`
    + track.pts.map((p, i) => `<trkpt lat="${p[1].toFixed(6)}" lon="${p[0].toFixed(6)}">${p[2] == null ? '' : `<ele>${(+p[2]).toFixed(1)}</ele>`}${times ? `<time>${new Date(startMs + times(c[i]) * 1000).toISOString()}</time>` : ''}</trkpt>`).join('\n')
    + '\n</trkseg></trk>\n</gpx>\n';
}
