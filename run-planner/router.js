/* ================= routing inside the browser =================
   Builds a walking and cycling network from the same OpenStreetMap tiles the map draws, then finds the
   easiest way through it. Coordinates are tile units across the whole world: about half a metre each here. */
const EXT = 4096, WORLD = EXT * 16384, CELL = 32, GRID = 128;
const toX = lon => ((lon + 180) / 360) * WORLD, toY = lat => ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * WORLD;
const toLon = x => (x / WORLD) * 360 - 180, toLat = y => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) / RAD;
const unitM = y => (2 * Math.PI * 6371008.8 * Math.cos(toLat(y) * RAD)) / WORLD;

/* ---------- vector tiles ---------- */
function readTile(buf, want) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength), td = new TextDecoder(), out = {}; let p = 0;
  const vi = () => { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r; };
  const each = (end, fn) => { while (p < end) { const k = vi(), w = k & 7, f = Math.floor(k / 8); if (w === 0) fn(f, vi(), 0); else if (w === 2) { const n = vi(), e = p + n; fn(f, p, e); p = e; } else if (w === 5) { fn(f, dv.getFloat32(p, true), 0); p += 4; } else if (w === 1) { fn(f, dv.getFloat64(p, true), 0); p += 8; } else throw new Error('bad tile'); } };
  const str = (a, e) => td.decode(b.subarray(a, e));
  each(b.length, (f, a, e) => {
    if (f !== 3) return; let name = '', ext = 4096; const feats = [], keys = [], vals = [];
    each(e, (f, a, e) => {
      if (f === 1) name = str(a, e); else if (f === 2) feats.push([a, e]); else if (f === 3) keys.push(str(a, e)); else if (f === 5) ext = a;
      else if (f === 4) { let v = null; each(e, (f, a, e) => { v = f === 1 ? str(a, e) : f === 6 ? (a % 2 ? -(a + 1) / 2 : a / 2) : f === 7 ? !!a : f === 4 && a > 2 ** 52 ? a - 2 ** 64 : a; }); vals.push(v); }
    });
    if (!want.includes(name)) return; const back = p, k = EXT / ext;
    out[name] = feats.map(([a, e]) => {
      const q = { t: 0, p: {}, g: [] }; p = a;
      each(e, (f, a, e) => {
        if (f === 3) q.t = a;
        else if (f === 2) { p = a; while (p < e) { const i = vi(), j = vi(); q.p[keys[i]] = vals[j]; } }
        else if (f === 4) { p = a; let x = 0, y = 0, r = null; const zz = () => { const v = vi(); return v % 2 ? -(v + 1) / 2 : v / 2; }; while (p < e) { const c = vi(), n = c >> 3; if ((c & 7) === 7) { if (r) r.push(r[0], r[1]); continue; } for (let i = 0; i < n; i++) { x += zz(); y += zz(); if ((c & 7) === 1) q.g.push((r = [])); r.push(x * k, y * k); } } }
      });
      return q;
    }); p = back;
  });
  return out;
}

/* ---------- what each line is ---------- */
const KIND = { path: 0, cycleway: 1, footway: 2, pedestrian: 3, steps: 4, bridleway: 5, minor: 6, service: 7, alley: 8, drive: 9, tertiary: 10, secondary: 11, primary: 12, trunk: 13, pier: 14 };
function wayOf(p) {
  let k; const s = p.subclass, v = p.service;
  if (p.indoor || p.class === 'motorway') return null;
  if (p.class === 'path') { if (s === 'platform' || s === 'corridor') return null; k = KIND[s] ?? 0; }
  else if (p.class === 'track') k = 0; else if (p.class === 'service') k = v === 'driveway' || v === 'parking_aisle' || v === 'drive-through' ? 9 : v === 'alley' ? 8 : 7;
  else if (p.class === 'minor' || p.class === 'tertiary' || p.class === 'secondary' || p.class === 'primary' || p.class === 'trunk' || p.class === 'pier') k = KIND[p.class]; else return null;
  const f = p.foot, b = p.bicycle, open = x => x === 'yes' || x === 'designated' || x === 'permissive' || x === 'official' || x === 'optional_sidepath';
  const shut = p.access === 'no' || p.access === 'private', foot = open(f) ? 1 : f === 'no' || f === 'private' ? 2 : f === 'customers' ? 3 : f === 'use_sidepath' ? 4 : shut ? 5 : 0;
  const bike = b === 'designated' ? 2 : open(b) ? 1 : b === 'no' || b === 'private' || b === 'dismount' ? 3 : b === 'use_sidepath' ? 4 : shut ? 5 : 0;
  if (foot === 5 && bike === 5) return null;
  return { k, foot, bike, one: k > 5 && k < 14 ? +p.oneway || 0 : 0, srf: p.surface === 'paved' ? 1 : p.surface === 'unpaved' ? 2 : 0, lev: (+p.layer || 0) * 3 + (p.brunnel === 'bridge' ? 1 : p.brunnel === 'tunnel' ? 2 : 0), br: p.brunnel === 'bridge' || p.brunnel === 'tunnel' ? 1 : 0 };
}

/* ---------- parks, water and main roads as a coarse grid ---------- */
const PARKS = new Set(['park', 'recreation_ground', 'wood', 'forest', 'grassland', 'meadow', 'scrub', 'heath', 'wetland', 'village_green', 'golf_course', 'nature_reserve', 'marsh', 'garden']);
function groundOf(L) {
  const g = new Uint8Array(GRID * GRID), water = new Uint8Array(GRID * GRID), main = new Uint8Array(GRID * GRID);
  const fill = (rings, a, v) => { for (let r = 0; r < GRID; r++) { const y = (r + 0.5) * CELL, xs = []; for (const q of rings) for (let i = 2; i < q.length; i += 2) { const y0 = q[i - 1], y1 = q[i + 1]; if (y0 > y !== y1 > y) xs.push(q[i - 2] + ((y - y0) / (y1 - y0)) * (q[i] - q[i - 2])); } xs.sort((m, n) => m - n); for (let i = 0; i + 1 < xs.length; i += 2) for (let c = Math.max(0, Math.ceil(xs[i] / CELL - 0.5)); c < GRID && (c + 0.5) * CELL < xs[i + 1]; c++) a[r * GRID + c] |= v; } };
  const trace = (q, a, v) => { for (let i = 2; i < q.length; i += 2) { const n = Math.ceil(Math.hypot(q[i] - q[i - 2], q[i + 1] - q[i - 1]) / (CELL * 0.7)) || 1; for (let j = 0; j <= n; j++) { const c = Math.floor((q[i - 2] + ((q[i] - q[i - 2]) * j) / n) / CELL), r = Math.floor((q[i - 1] + ((q[i + 1] - q[i - 1]) * j) / n) / CELL); if (c >= 0 && r >= 0 && c < GRID && r < GRID) a[r * GRID + c] |= v; } } };
  const grow = (a, n) => { const t = new Uint8Array(a.length); for (let r = 0; r < GRID; r++) for (let c = 0; c < GRID; c++) if (a[r * GRID + c]) for (let d = Math.max(0, c - n); d <= Math.min(GRID - 1, c + n); d++) t[r * GRID + d] = 1; a.fill(0); for (let c = 0; c < GRID; c++) for (let r = 0; r < GRID; r++) if (t[r * GRID + c]) for (let d = Math.max(0, r - n); d <= Math.min(GRID - 1, r + n); d++) a[d * GRID + c] = 1; };
  for (const f of L.landcover || []) if (f.t === 3 && (PARKS.has(f.p.subclass) || f.p.class === 'wood')) fill(f.g, g, 1);
  for (const f of L.park || []) if (f.t === 3 && !/protected|historic/i.test(f.p.class || '')) fill(f.g, g, 1);
  for (const f of L.water || []) if (f.t === 3 && !/swimming|dock/.test(f.p.class || '')) fill(f.g, water, 1);
  for (const f of L.waterway || []) if (f.t === 2 && /river|stream|canal/.test(f.p.class || '')) for (const q of f.g) trace(q, water, 1);
  for (const f of L.transportation || []) if (f.t === 2 && /^(motorway|trunk|primary|secondary)$/.test(f.p.class) && f.p.brunnel !== 'tunnel') for (const q of f.g) trace(q, main, 1);
  grow(water, 3); grow(main, 1);
  for (let i = 0; i < g.length; i++) g[i] |= (water[i] ? 2 : 0) | (main[i] ? 4 : 0);
  return g;
}

/* ---------- the network ---------- */
function newNet() { return { nx: [], ny: [], big: [], head: [], up: [], len: [], cells: new Map(), a: [], b: [], m: [], w: [], grn: [], nse: [], da: [], db: [], g0: [], gx: [], gy: [], nextA: [], nextB: [], ways: [], tiles: new Map() }; }
function nodeAt(N, x, y, r) {
  const cx = Math.floor(x / 4), cy = Math.floor(y / 4); let best = -1, bd = r * r;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const l = N.cells.get((cx + i) * 3e7 + cy + j); if (l) for (const n of l) { const d = (N.nx[n] - x) ** 2 + (N.ny[n] - y) ** 2; if (d <= bd) { bd = d; best = n; } } }
  if (best >= 0) return best;
  const n = N.nx.length, k = cx * 3e7 + cy, l = N.cells.get(k); if (l) l.push(n); else N.cells.set(k, [n]);
  N.nx.push(x); N.ny.push(y); N.big.push(0); N.head.push(-1); N.up.push(n); N.len.push(0); return n;
}
const root = (N, n) => { while (N.up[n] !== n) n = N.up[n] = N.up[N.up[n]]; return n; };
/* Keep only what's inside this tile, so nothing is counted twice along the edges */
function clipLine(q) {
  const out = []; let cur = null;
  for (let i = 2; i < q.length; i += 2) {
    const x0 = q[i - 2], y0 = q[i - 1], dx = q[i] - x0, dy = q[i + 1] - y0; let a = 0, b = 1, ok = true;
    for (const [d, lo, hi] of [[dx, -x0, EXT - x0], [dy, -y0, EXT - y0]]) { if (!d) { if (lo > 0 || hi < 0) ok = false; } else { const s = lo / d, t = hi / d; a = Math.max(a, Math.min(s, t)); b = Math.min(b, Math.max(s, t)); } }
    if (!ok || a >= b) { cur = null; continue; }
    if (!cur || a > 0) out.push((cur = [x0 + a * dx, y0 + a * dy])); cur.push(x0 + b * dx, y0 + b * dy); if (b < 1) cur = null;
  }
  return out;
}
function addTile(N, L, tx, ty) {
  const key = tx * 20000 + ty; if (N.tiles.has(key)) return; const ground = groundOf(L), lines = [], from = N.a.length, ox = tx * EXT, oy = ty * EXT;
  for (const f of L.transportation || []) {
    if (f.t !== 2 && !(f.t === 3 && (f.p.class === 'pier' || (f.p.class === 'path' && f.p.subclass === 'pedestrian')))) continue;
    const w = wayOf(f.p); if (!w) continue; for (const r of f.g) for (const q of clipLine(r)) if (q.length > 3) lines.push({ w, q, cut: [] });
  }
  /* index of short pieces, padded a little so a point only needs its own cell */
  const C = 64, W = EXT / C, cell = Array.from({ length: W * W }, () => null), sl = [], si = [];
  lines.forEach((l, li) => { for (let i = 2; i < l.q.length; i += 2) {
    const x0 = l.q[i - 2], y0 = l.q[i - 1], x1 = l.q[i], y1 = l.q[i + 1], id = sl.length, h = Math.hypot(x1 - x0, y1 - y0) || 1; sl.push(li); si.push(i - 2);
    for (let c = Math.max(0, Math.floor((Math.min(x0, x1) - 3) / C)); c <= Math.min(W - 1, Math.floor((Math.max(x0, x1) + 3) / C)); c++) for (let r = Math.max(0, Math.floor((Math.min(y0, y1) - 3) / C)); r <= Math.min(W - 1, Math.floor((Math.max(y0, y1) + 3) / C)); r++) {
      if (h > C && Math.abs((x1 - x0) * (y0 - (r + 0.5) * C) - (x0 - (c + 0.5) * C) * (y1 - y0)) / h > C * 0.71 + 3) continue; (cell[r * W + c] ||= []).push(id); }
  } });
  /* where one line ends on another, or passes through one of its points */
  lines.forEach((l, li) => { const q = l.q, n = q.length; for (let i = 0; i < n; i += 2) {
    const end = i === 0 || i === n - 2, tol = end ? 2.3 : 1.2, x = q[i], y = q[i + 1], c = cell[Math.min(W - 1, Math.floor(y / C)) * W + Math.min(W - 1, Math.floor(x / C))]; if (end) l.cut.push([i / 2, x, y]); if (!c) continue; let hit = false;
    for (const s of c) {
      const o = lines[sl[s]], j = si[s]; if (o === l && (!end || Math.abs(j - i) < 4 || Math.abs(j + 2 - i) < 4)) continue; if (!end && o.w.lev !== l.w.lev) continue;
      const ax = o.q[j], ay = o.q[j + 1], bx = o.q[j + 2] - ax, by = o.q[j + 3] - ay, t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1), d = Math.hypot(ax + t * bx - x, ay + t * by - y); if (d > tol) continue;
      const len = Math.hypot(bx, by); hit = true; if (t * len < tol) o.cut.push([j / 2, ax, ay]); else if ((1 - t) * len < tol) o.cut.push([j / 2 + 1, ax + bx, ay + by]); else o.cut.push([j / 2 + t, x, y]);
    }
    if (hit && !end) l.cut.push([i / 2, x, y]);
  } });
  /* plain crossings on the same level */
  cell.forEach((c, ci) => { if (c) for (let a = 0; a < c.length; a++) for (let b = a + 1; b < c.length; b++) {
    const s = c[a], t = c[b], l = lines[sl[s]], o = lines[sl[t]]; if (l.w.lev !== o.w.lev || (l === o && Math.abs(si[s] - si[t]) < 4)) continue; const i = si[s], j = si[t];
    const x0 = l.q[i], y0 = l.q[i + 1], ux = l.q[i + 2] - x0, uy = l.q[i + 3] - y0, x1 = o.q[j], y1 = o.q[j + 1], vx = o.q[j + 2] - x1, vy = o.q[j + 3] - y1, det = ux * vy - uy * vx; if (!det) continue;
    const p = ((x1 - x0) * vy - (y1 - y0) * vx) / det, r = ((x1 - x0) * uy - (y1 - y0) * ux) / det; if (p <= 0 || p >= 1 || r <= 0 || r >= 1) continue; const x = x0 + p * ux, y = y0 + p * uy;
    if (Math.min(W - 1, Math.floor(y / C)) * W + Math.min(W - 1, Math.floor(x / C)) !== ci) continue; l.cut.push([i / 2 + p, x, y]); o.cut.push([j / 2 + r, x, y]);
  } });
  const mPer = unitM(oy + EXT / 2), at = (x, y) => ground[Math.min(GRID - 1, Math.max(0, Math.floor(y / CELL))) * GRID + Math.min(GRID - 1, Math.max(0, Math.floor(x / CELL)))];
  for (const l of lines) {
    const wi = N.ways.push(l.w) - 1, q = l.q; l.cut.sort((a, b) => a[0] - b[0]); let pn = -1, pc = null;
    for (const c of l.cut) {
      const edge = c[1] < 0.5 || c[2] < 0.5 || c[1] > EXT - 0.5 || c[2] > EXT - 0.5, n = nodeAt(N, ox + c[1], oy + c[2], edge ? 3 : 1.6);
      if (pc) {
        const g0 = N.gx.length, X = [N.nx[pn]], Y = [N.ny[pn]]; for (let v = Math.floor(pc[0]) + 1; v < c[0]; v++) { X.push(ox + q[v * 2]); Y.push(oy + q[v * 2 + 1]); } X.push(N.nx[n]); Y.push(N.ny[n]);
        let m = 0, k = 0, g = 0, z = 0; for (let i = 1; i < X.length; i++) { const d = Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]), s = Math.max(1, Math.ceil(d / 48)); m += d; for (let j = 0; j < s; j++) { const v = at(X[i - 1] + ((X[i] - X[i - 1]) * (j + 0.5)) / s - ox, Y[i - 1] + ((Y[i] - Y[i - 1]) * (j + 0.5)) / s - oy), w = d / s; k += w; if (v & 3) g += w; if (v & 4) z += w; } }
        if (n !== pn || m > 4) {
          const e = N.a.length, dir = (i, j) => (Math.atan2(Y[j] - Y[i], X[j] - X[i]) / Math.PI) * 128; N.a.push(pn); N.b.push(n); N.m.push(m * mPer); N.w.push(wi); N.grn.push(g / (k || 1)); N.nse.push(z / (k || 1)); N.da.push(dir(0, 1)); N.db.push(dir(X.length - 1, X.length - 2)); N.g0.push(g0); for (let i = 0; i < X.length; i++) { N.gx.push(X[i]); N.gy.push(Y[i]); }
          N.nextA.push(N.head[pn]); N.head[pn] = e * 2; N.nextB.push(N.head[n]); N.head[n] = e * 2 + 1; const kd = l.w.k; if (kd > 9 && kd < 14) { N.big[pn] = Math.max(N.big[pn], kd); N.big[n] = Math.max(N.big[n], kd); }
          const ra = root(N, pn), rb = root(N, n); if (ra !== rb) { N.up[ra] = rb; N.len[rb] += N.len[ra]; } N.len[root(N, n)] += m * mPer;
        }
      }
      pn = n; pc = c;
    }
  }
  N.tiles.set(key, [from, N.a.length]);
}
const geoEnd = (N, e) => (e + 1 < N.g0.length ? N.g0[e + 1] : N.gx.length);

/* ---------- how pleasant each kind of way is ---------- */
const FOOT = o => [1, 1.05, 1.4, 1.15, o.nosteps ? 12 : 2, 1.2, 1.55, 1.8, 1.6, 3, o.main ? 2.3 : 1.6, o.main ? 3.4 : 1.8, o.main ? 4.5 : 2, o.main ? 6 : 3, 1.2];
const RIDE = o => [1.05, 1, 1.1, 1.6, o.nosteps ? 60 : 15, 5, 1.35, 1.9, 1.7, 4, o.main ? 1.75 : 1.4, o.main ? 2.5 : 1.6, o.main ? 3.6 : 1.9, o.main ? 6.5 : 4, 2];
const EDGE_NO = 1e7;
function costs(N, o, ride) {
  const base = (ride ? RIDE : FOOT)(o), pref = +o.surf || 0;
  return (e, back) => {
    const w = N.ways[N.w[e]], k = w.k, grn = N.grn[e]; let f = base[k];
    if (ride) {
      if (w.bike === 5 || (w.one && (w.one > 0) === back && k > 5 && w.bike !== 2)) { if (w.bike === 5 || k > 10) return EDGE_NO; f += 5; }
      if (w.bike === 3) f = Math.max(f, 8); else if (k === 2 && !w.bike) f = 6; else if (k === 3 && !w.bike) f = 6; else if (k === 0 && !w.bike) f = 1.7; if (w.bike === 4) f *= 1.5; if (w.bike === 2 && k > 5) f *= 0.85;
    } else { if (w.foot === 5) return EDGE_NO; if (k === 2 && grn > 0.5) f = 1.05; if (w.foot === 2) f *= 6; else if (w.foot === 3) f *= 3; else if (w.foot === 4) f *= 1.3; }
    if (o.main && !(k > 10 && k < 14)) f += (ride ? 0.1 : 0.35) * N.nse[e]; if (o.scenic) f += (ride ? 0.15 : 0.3) * (1 - grn);
    if (pref === 1 && w.srf === 2) f += ride ? 1.5 : 1.2; if (pref === 2 && w.srf !== 2 && !(k === 0 && !w.srf)) f += ride ? 0.5 : 0.8; if (!pref && ride && w.srf === 2) f += 0.25;
    return f;
  };
}
/* Closest usable way to a point, skipping scraps that don't join up with the rest */
function snapTo(N, p, fac, maxM = 500) {
  const x = toX(p[0]), y = toY(p[1]), tx = Math.floor(x / EXT), ty = Math.floor(y / EXT), u = unitM(y); let best = null, big = 0;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const r = N.tiles.get((tx + i) * 20000 + ty + j); if (r) for (let e = r[0]; e < r[1]; e += 7) big = Math.max(big, N.len[root(N, N.a[e])]); }
  const need = Math.min(4000, big * 0.5);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const gx = Math.max(0, (tx + i) * EXT - x, x - (tx + i + 1) * EXT) * u, gy = Math.max(0, (ty + j) * EXT - y, y - (ty + j + 1) * EXT) * u; if (Math.hypot(gx, gy) > (best ? best.s : maxM)) continue;
    const r = N.tiles.get((tx + i) * 20000 + ty + j); if (!r) continue;
    for (let e = r[0]; e < r[1]; e++) {
      const lim = (best ? best.s : maxM) / u, g1 = geoEnd(N, e); let f = 0;
      for (let g = N.g0[e] + 1; g < g1; g++) {
        const ax = N.gx[g - 1], ay = N.gy[g - 1], bx = N.gx[g] - ax, by = N.gy[g] - ay; if (Math.min(ax, ax + bx) > x + lim || Math.max(ax, ax + bx) < x - lim || Math.min(ay, ay + by) > y + lim || Math.max(ay, ay + by) < y - lim) continue;
        const t = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1), d = Math.hypot(ax + t * bx - x, ay + t * by - y) * u; if (d > (best ? best.s : maxM)) continue;
        if (!f) { f = Math.min(fac(e, false), fac(e, true)); if (f >= EDGE_NO || N.len[root(N, N.a[e])] < need) break; }
        const s = d + Math.min(40, (f - 1) * 5); if (!best || s < best.s) best = { s, d, e, g, x: ax + t * bx, y: ay + t * by };
      }
    }
  }
  if (!best) return null; const g0 = N.g0[best.e]; let m = 0; for (let g = g0 + 1; g < best.g; g++) m += Math.hypot(N.gx[g] - N.gx[g - 1], N.gy[g] - N.gy[g - 1]); best.at = Math.min(N.m[best.e], (m + Math.hypot(best.x - N.gx[best.g - 1], best.y - N.gy[best.g - 1])) * u); return best;
}
/* A* from one snapped point to another. ele, when given, returns the height at a node. */
function findWay(N, A, B, o, ride, ele) {
  const fac = costs(N, o, ride), n = N.nx.length, g = new Float64Array(n).fill(Infinity), via = new Int32Array(n).fill(-1), done = new Uint8Array(n), hf = [], hn = [], u = unitM(A.y);
  const h = i => Math.hypot(N.nx[i] - B.x, N.ny[i] - B.y) * u * 1.05, turn = ride ? 14 : 8, cross = ride ? 35 : 30, up = o.flat ? (ride ? 160 : 140) : ride ? 60 : 30, down = o.flat ? (ride ? 60 : 40) : ride ? 20 : 0;
  const push = (i, f) => { let k = hf.length; hf.push(f); hn.push(i); while (k) { const p = (k - 1) >> 1; if (hf[p] <= f) break; hf[k] = hf[p]; hn[k] = hn[p]; k = p; } hf[k] = f; hn[k] = i; };
  const pop = () => { const r = hn[0], f = hf.pop(), i = hn.pop(), m = hf.length; if (m) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= m) break; if (c + 1 < m && hf[c + 1] < hf[c]) c++; if (hf[c] >= f) break; hf[k] = hf[c]; hn[k] = hn[c]; k = c; } hf[k] = f; hn[k] = i; } return r; };
  const fA = fac(A.e, true), rA = fac(A.e, false), fB = fac(B.e, false), rB = fac(B.e, true), a = N.a, b = N.b, set = (i, c, v) => { if (c < g[i]) { g[i] = c; via[i] = v; push(i, c + h(i)); } }; let best = Infinity, end = -1;
  if (A.e === B.e) { const d = B.at - A.at, c = Math.abs(d) * (d >= 0 ? rA : fA); if (Math.abs(d) * 20 >= c) { best = c; end = -2; } }
  if (fA < EDGE_NO) set(a[A.e], A.at * fA, -2); if (rA < EDGE_NO) set(b[A.e], (N.m[A.e] - A.at) * rA, -3);
  while (hf.length) {
    if (hf[0] >= best) break; const i = pop(); if (done[i]) continue; done[i] = 1; const gi = g[i], v = via[i];
    if (i === a[B.e] && fB < EDGE_NO && gi + B.at * fB < best) { best = gi + B.at * fB; end = i * 2; } if (i === b[B.e] && rB < EDGE_NO && gi + (N.m[B.e] - B.at) * rB < best) { best = gi + (N.m[B.e] - B.at) * rB; end = i * 2 + 1; }
    const pe = v >= 0 ? v >> 1 : A.e, pk = N.ways[N.w[pe]].k, pd = v >= 0 ? (v & 1 ? N.da[pe] : N.db[pe]) : v === -2 ? N.da[pe] : N.db[pe], pBig = pk > 10 && pk < 14, zi = ele ? ele(i) : null;
    for (let q = N.head[i]; q >= 0; q = q & 1 ? N.nextB[q >> 1] : N.nextA[q >> 1]) {
      const e = q >> 1, back = (q & 1) === 1, j = back ? a[e] : b[e]; if (done[j] || e === pe) continue; const f = fac(e, back); if (f >= EDGE_NO) continue; const m = N.m[e]; let c = m * f; const k = N.ways[N.w[e]].k;
      if (N.big[i] > 10 && !pBig && !(k > 10 && k < 14)) c += cross; let t = Math.abs((back ? N.db[e] : N.da[e]) - pd) % 256; if (t > 128) t = 256 - t; if (t < 88) c += turn; /* 128 is straight on */
      if (zi != null) { const zj = ele(j); if (zj != null) { const d = zj - zi; if (d > 0) c += up * Math.max(0, d - 0.015 * m); else if (down) c += down * Math.max(0, -d - 0.03 * m); } }
      set(j, gi + c, q);
    }
  }
  if (end === -1) return null;
  const steps = []; if (end === -2) steps.push([A.e, A.at, B.at]);
  else { let i = end >> 1; steps.push([B.e, end & 1 ? N.m[B.e] : 0, B.at]); while (via[i] >= 0) { const v = via[i], e = v >> 1; steps.push(v & 1 ? [e, N.m[e], 0] : [e, 0, N.m[e]]); i = v & 1 ? b[e] : a[e]; } steps.push([A.e, A.at, via[i] === -2 ? 0 : N.m[A.e]]); steps.reverse(); }
  return { steps, cost: best };
}
/* Turn the chosen edges into a track with heights, surface and type for each piece */
function wayTrack(N, steps, eleAt) {
  const t = emptyTrack(); let last = null, prevBig = false, prevK = -1;
  for (const [e, s0, s1] of steps) {
    if (Math.abs(s1 - s0) < 0.01) continue; const w = N.ways[N.w[e]], k = w.k, g0 = N.g0[e], g1 = geoEnd(N, e), u = unitM(N.gy[g0]), fwd = s1 > s0, lo = Math.min(s0, s1), hi = Math.max(s0, s1), P = []; let m = 0;
    for (let g = g0; g < g1; g++) { const d = g > g0 ? Math.hypot(N.gx[g] - N.gx[g - 1], N.gy[g] - N.gy[g - 1]) * u : 0; if (g > g0 && d) for (const c of [lo, hi]) if (c > m && c < m + d) { const f = (c - m) / d; P.push([c, N.gx[g - 1] + f * (N.gx[g] - N.gx[g - 1]), N.gy[g - 1] + f * (N.gy[g] - N.gy[g - 1])]); } m += d; if (m >= lo - 0.01 && m <= hi + 0.01) P.push([m, N.gx[g], N.gy[g]]); }
    if (!fwd) P.reverse(); const kd = k === 0 || k === 1 || k === 5 || k === 14 ? 0 : k < 5 ? (N.grn[e] > 0.5 ? 0 : 1) : k < 10 ? 2 : 3, isBig = k > 10 && k < 14, start = fwd ? N.a[e] : N.b[e], Q = [];
    P.forEach((p, i) => { if (i) { const a = P[i - 1], n = Math.min(60, Math.floor((Math.abs(p[0] - a[0]) || 0) / 40)); for (let j = 1; j < n; j++) Q.push([a[1] + ((p[1] - a[1]) * j) / n, a[2] + ((p[2] - a[2]) * j) / n]); } Q.push([p[1], p[2]]); });
    const z = Q.map(q => (eleAt ? eleAt(q[0], q[1]) : null)); if (w.br && z.length > 2 && z[0] != null && z[z.length - 1] != null) for (let i = 1; i < z.length - 1; i++) z[i] = z[0] + ((z[z.length - 1] - z[0]) * i) / (z.length - 1); /* the ground drops away under a bridge */
    if (last && prevK >= 0 && N.big[start] > 10 && !prevBig && !isBig) t.sig[t.sig.length - 1] = 1;
    Q.forEach((q, i) => { if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < 0.3) return; pushPt(t, [toLon(q[0]), toLat(q[1]), z[i]], kd, w.srf, 0, 0); last = q; }); prevBig = isBig; prevK = k;
  }
  if (t.cls.length > 1) { t.cls[0] = 4; t.srf[0] = 0; } return t;
}
/* Tiles along the way, wide enough to find a detour */
function tilesFor(p, q, wide = 1) {
  const x0 = toX(p[0]) / EXT, y0 = toY(p[1]) / EXT, x1 = toX(q[0]) / EXT, y1 = toY(q[1]) / EXT, m = (clamp(dist(p, q) * 0.22, 500, 2200) * wide) / (unitM(toY(p[1])) * EXT), out = [];
  for (let x = Math.floor(Math.min(x0, x1) - m); x <= Math.floor(Math.max(x0, x1) + m); x++) for (let y = Math.floor(Math.min(y0, y1) - m); y <= Math.floor(Math.max(y0, y1) + m); y++) {
    const cx = x + 0.5, cy = y + 0.5, dx = x1 - x0, dy = y1 - y0, t = clamp(((cx - x0) * dx + (cy - y0) * dy) / (dx * dx + dy * dy || 1), 0, 1), ex = Math.max(0, Math.abs(cx - x0 - t * dx) - 0.5), ey = Math.max(0, Math.abs(cy - y0 - t * dy) - 0.5); if (Math.hypot(ex, ey) <= m) out.push([x, y]);
  }
  return out;
}

/* ---------- heights, packed into the colours of a PNG ----------
   Read straight from the file: some browsers blur pixels read back from a canvas, which would wreck the numbers. */
async function readPng(buf) {
  const b = new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength), parts = []; let p = 8, w = 0, h = 0, ch = 3;
  while (p < b.length) { const n = dv.getUint32(p), t = String.fromCharCode(...b.subarray(p + 4, p + 8)), a = p + 8; if (t === 'IHDR') { w = dv.getUint32(a); h = dv.getUint32(a + 4); if (b[a + 8] !== 8 || b[a + 12]) throw new Error('png type'); ch = { 2: 3, 6: 4 }[b[a + 9]]; if (!ch) throw new Error('png type'); } if (t === 'IDAT') parts.push(b.subarray(a, a + n)); p = a + n + 4; }
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()), row = w * ch, out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) { const f = raw[y * (row + 1)], s = y * (row + 1) + 1, o = y * row; for (let i = 0; i < row; i++) { const l = i >= ch ? out[o + i - ch] : 0, u = y ? out[o + i - row] : 0, c = y && i >= ch ? out[o + i - row - ch] : 0; let v = 0; if (f === 1) v = l; else if (f === 2) v = u; else if (f === 3) v = (l + u) >> 1; else if (f === 4) { const q = l + u - c, a1 = Math.abs(q - l), a2 = Math.abs(q - u), a3 = Math.abs(q - c); v = a1 <= a2 && a1 <= a3 ? l : a2 <= a3 ? u : c; } out[o + i] = raw[s + i] + v; } }
  const e = new Float32Array(w * h); for (let i = 0; i < e.length; i++) e[i] = out[i * ch] * 256 + out[i * ch + 1] + out[i * ch + 2] / 256 - 32768;
  const sm = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const X = x + i, Y = y + j; if (X >= 0 && Y >= 0 && X < w && Y < h) { const g = (2 - Math.abs(i)) * (2 - Math.abs(j)); s += g * e[Y * w + X]; k += g; } } sm[y * w + x] = s / k; }
  return { w, h, e: sm };
}
/* DEM: map of "x,y" at zoom 12 to a decoded tile. x and y are world units. */
function heightAt(DEM, x, y) {
  const S = EXT * 4, tx = Math.floor(x / S), ty = Math.floor(y / S), t = DEM.get(tx * 5000 + ty); if (!t) return null;
  const px = clamp(((x / S - tx) * t.w) - 0.5, 0, t.w - 1.001), py = clamp(((y / S - ty) * t.h) - 0.5, 0, t.h - 1.001), i = Math.floor(px), j = Math.floor(py), f = px - i, g = py - j, e = t.e, o = j * t.w + i;
  return Math.max(-3, (e[o] * (1 - f) + e[o + 1] * f) * (1 - g) + (e[o + t.w] * (1 - f) + e[o + t.w + 1] * f) * g);
}
