// Receding-horizon segment search: from frame FROM, repeatedly plan the next H ms of steering (per-50-ms duty knots, cross-entropy search on all
// cores), score the end state against the reference line (time lead + speed gain, inside a lateral/heading tube), commit the first S ms of
// the best plan and re-plan from the real state. The rest of the line stays the reference's key presses.
// usage: node tools/segsearch.js <ref.json> <out.json> env: FROM TO H S LAM GENS TL TH K SIG NP
const cp = require('child_process'), fs = require('fs'), H0 = require('./hlib.js');
const E = process.env, KS = 50;
if (process.argv[2] === '--worker') {
  (async () => {
    const sim = await H0.createSim(); await sim.initFast();
    const bitsToL = (b, len) => { const L = { up: [], right: [], down: [], left: [], reset: [] }, on = [0, 0, 0, 0];
      for (let f = 0; f < len; f++) for (let k = 0; k < 4; k++) { const v = (b[f] >> k) & 1; if (v !== on[k]) { L[['up', 'right', 'down', 'left'][k]].push(f); on[k] = v; } }
      return L; };
    let line = null, m0 = 0;
    process.on('message', async q => {
      if (q.t === 'line') { line = Buffer.from(q.bits, 'base64'); m0 = q.m; await sim.setBase(bitsToL(line, q.m + 2), q.m + 1, q.m, q.m, q.m, 0); process.send({ id: q.id }); }
      else { const b = Uint8Array.from(line.subarray(0, m0 + q.H + 2)); const u = q.u; let acc = 0;
        if (u) for (let i = 0; i < u.length; i++) { const x = u[i]; for (let f = m0 + i * KS; f < Math.min(m0 + q.H, m0 + (i + 1) * KS); f++) {
          acc += Math.abs(x); let pulse = 0; if (acc >= 1) { acc -= 1; pulse = 1; } b[f] &= 5; if (pulse) b[f] |= x > 0 ? 2 : 8; } }
        const e = m0 + q.H, r = await sim.evalFrom(bitsToL(b, e + 2), m0, e, KS);
        process.send({ id: q.id, ok: !r.err && r.frames === e, pos: r.pos, speed: r.speed, cp: r.cp, S: r.S, fin: r.fin, bits: q.ret ? Buffer.from(b.subarray(m0, m0 + q.ret)).toString('base64') : undefined }); }
    });
    process.send({ ready: true });
  })();
  return;
}
(async () => {
  const [ref, out] = [process.argv[2], process.argv[3]], NP = +(E.NP || 4), FROM = +(E.FROM || 3000), TO = +(E.TO || 12000), H = +(E.H || 750), S = +(E.S || 250);
  const S0 = S, LAM = +(E.LAM || 32), GENS = +(E.GENS || 10), TL = +(E.TL || 0.25), TH = +(E.TH || 0.3), K = +(E.K || 4), SIG = +(E.SIG || 0.25);
  const sim = await H0.createSim(); await sim.initFast();
  const L0 = H0.load(ref), base = await sim.setBase(L0, 30000), P = base.P, V = base.V, C = base.C, FIN = base.frames;
  const N = FIN + 3000, bits = new Uint8Array(N); { const KB = { up: 1, right: 2, down: 4, left: 8 };
    for (const k in KB) { let on = 0, i = 0; const a = L0[k]; for (let f = 0; f < N; f++) { while (i < a.length && a[i] <= f) { on ^= 1; i++; } if (on) bits[f] |= KB[k]; } } }
  if (E.LINE) { const LL = H0.load(E.LINE), KB2 = { up: 1, right: 2, down: 4, left: 8 }; bits.fill(0); for (const k in KB2) { let on = 0, i = 0; const a = LL[k]; for (let f = 0; f < N; f++) { while (i < a.length && a[i] <= f) { on ^= 1; i++; } if (on) bits[f] |= KB2[k]; } } }
  const ws = []; const waiters = new Map(); let nid = 1;
  for (let i = 0; i < NP; i++) { const w = cp.fork(process.argv[1], ['--worker'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], execArgv: ['--max-old-space-size=2500'] });
    w.on('message', r => { if (r.id) { waiters.get(r.id)(r); waiters.delete(r.id); } }); w.ready = new Promise(res => w.once('message', res)); ws.push(w); }
  await Promise.all(ws.map(w => w.ready));
  const ask = (w, q) => new Promise(res => { const id = nid++; waiters.set(id, res); w.send({ ...q, id }); });
  const DYF = +(E.DYFROM || 1e9), DVM = +(E.DVM || 3), TLC = +(E.TLC || 0.08), THC = +(E.THC || 0.15);
  const meas = (S, i) => { // lat (m), heading error (deg), dy, fractional ref frame, for sample i (frame,x,y,z)
    const f = S[i], x = S[i + 1], y = S[i + 2], z = S[i + 3]; let bd = 1e18, bj = 0;
    for (let j = Math.max(1, f - 400); j < Math.min(FIN - 1, f + 600); j++) { const ax = P[3 * j], az = P[3 * j + 2], bx = P[3 * j + 3] - ax, bz = P[3 * j + 5] - az, L2 = bx * bx + bz * bz || 1e-12;
      const u = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / L2)), dx = ax + u * bx - x, dz = az + u * bz - z, d = dx * dx + dz * dz; if (d < bd) { bd = d; bj = j + u; } }
    const j = Math.floor(bj), bx = P[3 * j + 3] - P[3 * j], bz = P[3 * j + 5] - P[3 * j + 2], bl = Math.hypot(bx, bz) || 1e-9;
    const lat = ((x - P[3 * j]) * bz - (z - P[3 * j + 2]) * bx) / bl;
    const hx = x - S[i - 3], hz = z - S[i - 1], rx = P[3 * j] - P[3 * (j - 50)], rz = P[3 * j + 2] - P[3 * (j - 50) + 2];
    return { lat, dh: Math.atan2(hx * rz - hz * rx, hx * rx + hz * rz) * 180 / Math.PI, dy: f >= DYF ? 0 : Math.abs(y - P[3 * j + 1]), bj, j }; };
  const score = r => { // lower is better
    if (!r.ok) return 1e9; const S = r.S, n = S.length, e = S[n - 4], p = r.pos;
    let tube = 0; for (let i = 4; i + 3 < n; i += 4) { if (S[i] < e - H + 1) continue; const q = meas(S, i); tube = Math.max(tube, Math.max(Math.abs(q.lat) - TL * 1.5, 0) / TL, Math.max(q.dy - 0.4, 0)); }
    const q = meas(S, n - 4), cmt = (() => { for (let i = 4; i + 3 < n; i += 4) if (S[i] === e - H + S0) return meas(S, i); return null; })();
    const lead = q.bj - e, dv = r.speed - V[q.j];
    let pen = 300 * Math.max(0, dv - DVM) + 300 * Math.max(0, -dv - 1) + 3000 * tube + 3000 * Math.max(0, Math.abs(q.dh) - TH) / TH + 2000 * q.dy + 5000 * (r.cp !== C[q.j] ? 1 : 0);
    if (cmt) pen += 4000 * Math.max(0, Math.abs(cmt.lat) - TLC) / TLC + 4000 * Math.max(0, Math.abs(cmt.dh) - THC) / THC + 2000 * cmt.dy;
    r.comp = [q.lat, q.dh, q.dy, lead, dv].map(x => +x.toFixed(2)).join(" "); return -lead - K * dv + pen; };
  const BW = +(E.BW || 3), nk = Math.ceil(H / KS), SH = S / KS;
  const u0 = (line, f0) => { const u = new Float64Array(nk); for (let i = 0; i < nk; i++) { let r = 0, l = 0; for (let f = f0 + i * KS; f < f0 + (i + 1) * KS; f++) { r += (line[f] >> 1) & 1; l += (line[f] >> 3) & 1; } u[i] = (r - l) / KS; } return u; };
  console.log(`ref finish ${FIN}; Vref@${FROM}=${V[FROM].toFixed(2)}`);
  const evalMany = async cands => { const res = new Array(cands.length); let nx = 0; await Promise.all(ws.map(async w => { for (;;) { const i = nx++; if (i >= cands.length) return; res[i] = await ask(w, { t: 'eval', H, u: cands[i] ? Array.from(cands[i]) : null, ret: S }); } })); return res; };
  const planFrom = async (ln, m) => { // returns the best few committed options for one carried line
    await Promise.all(ws.map(w => ask(w, { t: 'line', bits: Buffer.from(ln.line.subarray(0, m + H + 2)).toString('base64'), m })));
    const ru = u0(ln.line, m); let mean = ln.mean ? Float64Array.from(ln.mean, (x, i) => i + SH < nk ? ln.mean[i + SH] : ru[i]) : ru.slice();
    const sd = new Float64Array(nk).fill(SIG), pool = [];
    { const r = (await evalMany([null]))[0]; pool.push({ s: score(r), bits: r.bits, u: ru, c: r.comp, base: true }); }
    for (let g = 0; g < GENS; g++) {
      const cands = []; for (let i = 0; i < LAM; i++) cands.push(Float64Array.from(mean, (x, k) => Math.max(-1, Math.min(1, x + sd[k] * (Math.random() + Math.random() + Math.random() - 1.5) * 2))));
      if (g === 0) cands[0] = Float64Array.from(mean);
      const res = await evalMany(cands), sc = res.map((r, i) => ({ s: score(r), i })).sort((a, b) => a.s - b.s);
      for (const q of sc.slice(0, 2)) pool.push({ s: q.s, bits: res[q.i].bits, u: cands[q.i], c: res[q.i].comp });
      const el = sc.slice(0, Math.max(3, LAM >> 2)); for (let k = 0; k < nk; k++) { let mu = 0; for (const e of el) mu += cands[e.i][k]; mu /= el.length; let v = 0; for (const e of el) v += (cands[e.i][k] - mu) ** 2; mean[k] = 0.5 * mean[k] + 0.5 * mu; sd[k] = Math.max(0.02, 0.6 * sd[k] + 0.4 * Math.sqrt(v / el.length) * 1.3); }
    }
    pool.sort((a, b) => a.s - b.s); const out = [], seen = new Set();
    for (const o of pool) { if (seen.has(o.bits)) continue; seen.add(o.bits); out.push(o); if (out.length >= 2) break; }
    return out; };
  let beam = [{ line: bits, mean: null }], m = FROM, last = null;
  while (m < TO) {
    const opts = [];
    for (const ln of beam) for (const o of await planFrom(ln, m)) { const nl = Uint8Array.from(ln.line); Buffer.from(o.bits, 'base64').forEach((b, i) => { nl[m + i] = b; }); opts.push({ line: nl, mean: o.u, s: o.s, c: o.c }); }
    opts.sort((a, b) => a.s - b.s); beam = opts.slice(0, BW); last = beam[0];
    console.log(`m=${m} beam ${beam.map(b => b.s.toFixed(1)).join(' ')} [lat dh dy lead dv] ${last.c}`); m += S;
  }
  const line = last.line;
  // write events
  const ev = []; for (const [bit, key] of [[1, 'KeyW'], [2, 'KeyD'], [4, 'KeyS'], [8, 'KeyA']]) { let on = false; for (let f = 0; f < N; f++) { const v = !!(line[f] & bit); if (v !== on) { ev.push([f, key, v]); on = v; } } }
  ev.sort((a, b) => a[0] - b[0]); fs.writeFileSync(out, JSON.stringify(ev)); ws.forEach(w => w.kill()); process.exit(0);
})();
