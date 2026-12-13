// Closed-loop racing-line search: CMA-ES over a lateral-offset profile (and controller gains) for a PD path follower.
// The follower (worker op 'pathRun') steers the car along the reference line shifted sideways by an offset profile, turning its
// steering command into 1 ms key presses by sigma-delta dithering. Because the controller absorbs small differences, the search
// landscape is smooth (unlike toggling individual key presses), and a run that does not finish is still scored by how far it got.
// Objective: finish frames; unfinished: 30000 + (finish - progress).
// usage: [STAGE=gains|off|all|ff (ff: feed-forward replay of the reference with per-knot steering-duty perturbations, in [-1,1])] [NP=cores] [LAM=pop] [GENS=n] [MIN=minutes] [KP=20 KD=2 LOOK=60] [KS=100] [OFFFROM=ms OFFTO=ms] [SIGMA=0.3]
//        [X0=params.json] [OUT=best.json] node tools/pathcma.js [ref=inputs/summer1_opt.json]
const { fork } = require('child_process'), fs = require('fs'), os = require('os');
const E = process.env, refFile = process.argv[2] || 'inputs/summer1_opt.json';
const KS = +(E.KS || 100);

if (process.argv[2] === 'child') {
  const H = require('./hlib.js');
  (async () => {
    const s = await H.createSim(); await s.initFast();
    const L = H.load(process.argv[3]), st = H.toState(L), RB = new Uint8Array(H.N);
    for (let f = 0; f < H.N; f++) RB[f] = st.up[f] | st.right[f] << 1 | st.down[f] << 2 | st.left[f] << 3;
    const b = await s.setBase(L, 30000, 0, 0, 0, 0);
    process.send({ ready: true, frames: b.frames });
    process.on('message', async m => {
      const r = await s.raw({ op: 'pathRun', P: b.P, N: b.frames, off: Float32Array.from(m.ff ? [0] : m.off), KS, look: m.look, kp: m.kp, kd: m.kd, W: 0, cap: 30000, rec: !!m.rec, ck: [3000,6000,9000,12000,15000,17500,19500,21000,21500,21800], RB: m.ff ? RB : undefined, dl: m.ff ? Float32Array.from(m.off) : undefined, dg: m.ff && m.dg ? Float32Array.from(m.dg) : undefined });
      process.send({ id: m.id, tc: Array.from(r.tc), fin: r.fin, frames: r.frames, prog: r.prog, bits: m.rec && r.bits ? Buffer.from(r.bits).toString('base64') : undefined });
    });
  })();
  return;
}

(async () => {
  const NP = +(E.NP || os.cpus().length), STAGE = E.STAGE || 'gains';
  const kids = [], FIN = await new Promise(res => {
    let n = 0, fr = 0;
    for (let i = 0; i < NP; i++) { const c = fork(__filename, ['child', refFile]); kids.push(c); c.once('message', m => { fr = m.frames; if (++n === NP) res(fr); }); }
  });
  const nKnots = Math.ceil(FIN / KS) + 2;
  const kFrom = Math.floor(+(E.OFFFROM || 0) / KS), kTo = Math.min(nKnots, Math.ceil(+(E.OFFTO || FIN) / KS));
  const FF = STAGE === 'ff', nOff = STAGE === 'gains' ? 0 : kTo - kFrom, nG = (STAGE === 'off' || FF) ? 0 : 3, THR = FF && !!E.THR, n = nG + nOff + (THR ? nOff : 0);
  const g0 = { kp: +(E.KP || 20), kd: +(E.KD || 2), look: +(E.LOOK || 60) };
  let x0 = JSON.parse(E.X0 ? fs.readFileSync(E.X0) : '{}');
  const decode = (x, rec) => {
    const G = nG ? { kp: g0.kp * Math.exp(x[0]), kd: g0.kd * Math.exp(x[1]), look: Math.max(5, Math.round(g0.look * Math.exp(x[2]))) } : g0;
    const off = new Array(nKnots).fill(0); if (x0.off) x0.off.forEach((v, i) => off[i] = v);
    for (let k = 0; k < nOff; k++) off[kFrom + k] = x[nG + k];
    if (FF) for (let k = 0; k < nKnots; k++) off[k] = Math.max(-1, Math.min(1, off[k]));
    let dg; if (THR) { dg = new Array(nKnots).fill(0); for (let k = 0; k < nOff; k++) dg[kFrom + k] = Math.max(-1, Math.min(1, x[nG + nOff + k])); }
    return { ...G, off, dg, rec, ff: FF };
  };
  let idc = 0;
  const evalBatch = (xs, rec) => new Promise(res => {
    const out = new Array(xs.length); let next = 0, done = 0;
    const feed = c => { if (next >= xs.length) return; const i = next++; const h = ++idc; const on = m => { if (m.id !== h) return; c.off('message', on); out[i] = m; if (++done === xs.length) res(out); else feed(c); }; c.on('message', on); c.send({ id: h, ...decode(xs[i], rec) }); };
    kids.forEach(feed);
  });
  let tcRef = null;   // checkpoint crossing times of the start point: finishers are ranked by finish frame, ties broken by being ahead at checkpoints
  const score = r => r.fin ? r.frames + (tcRef ? 0.01 * r.tc.reduce((a, v, i) => a + (v - tcRef[i]), 0) : 0) : 30000 + (FIN - r.prog) + (tcRef && E.TCDNF ? 0.05 * r.tc.reduce((a, v, i) => a + (v < 0 ? 1000 : v - tcRef[i]), 0) : 0);
  // sep-CMA-ES
  const lam = +(E.LAM || Math.max(16, NP * 2)), mu = Math.floor(lam / 2);
  let w = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1)); const sw = w.reduce((a, b) => a + b); w = w.map(v => v / sw);
  const mueff = 1 / w.reduce((a, b) => a + b * b, 0);
  const cs = (mueff + 2) / (n + mueff + 5), ds = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + cs;
  const cc = (4 + mueff / n) / (n + 4 + 2 * mueff / n), c1 = 2 / ((n + 1.3) ** 2 + mueff) * (n + 2) / 3, cmu = Math.min(1 - c1, 2 * (mueff - 2 + 1 / mueff) / ((n + 2) ** 2 + mueff) * (n + 2) / 3);
  const chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
  let m = new Array(n).fill(0), C = new Array(n).fill(1), ps = new Array(n).fill(0), pc = new Array(n).fill(0), sigma = +(E.SIGMA || 0.3);
  if (THR && E.TAP) { const [ta, tb, tv] = E.TAP.split(',').map(Number); for (let k = 0; k < nOff; k++) { const t = (kFrom + k) * KS; if (t >= ta && t <= tb) m[nG + nOff + k] = tv; } }   // initial throttle-channel mean (brake tap)
  if (E.CMAX) { const o = JSON.parse(fs.readFileSync(E.CMAX)); m = o.m; C = o.C; sigma = o.sigma; }
  const randn = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const t0 = Date.now(), MIN = +(E.MIN || 60), GENS = +(E.GENS || 1e9);
  let best = { s: 1e18 };
  const base = (await evalBatch([m.slice()]))[0]; tcRef = base.tc; console.log('start point:', score(base), base.fin ? 'finished' : `progress ${Math.round(base.prog)}`);
  for (let gen = 1; gen <= GENS && (Date.now() - t0) < MIN * 60000; gen++) {
    const ys = [], xs = [];
    for (let k = 0; k < lam; k++) { const y = m.map((_, i) => Math.sqrt(C[i]) * randn()); ys.push(y); xs.push(m.map((v, i) => v + sigma * y[i])); }
    const res = await evalBatch(xs), sc = res.map(score);
    const ord = sc.map((s, i) => i).sort((a, b) => sc[a] - sc[b]);
    if (sc[ord[0]] < best.s) { best = { s: sc[ord[0]], x: xs[ord[0]].slice(), r: res[ord[0]] }; }
    const yw = new Array(n).fill(0); for (let k = 0; k < mu; k++) for (let i = 0; i < n; i++) yw[i] += w[k] * ys[ord[k]][i];
    m = m.map((v, i) => v + sigma * yw[i]);
    ps = ps.map((v, i) => (1 - cs) * v + Math.sqrt(cs * (2 - cs) * mueff) * yw[i] / Math.sqrt(C[i]));
    const pn = Math.sqrt(ps.reduce((a, b) => a + b * b, 0)), hs = pn / Math.sqrt(1 - (1 - cs) ** (2 * gen)) / chiN < 1.4 + 2 / (n + 1) ? 1 : 0;
    pc = pc.map((v, i) => (1 - cc) * v + hs * Math.sqrt(cc * (2 - cc) * mueff) * yw[i]);
    C = C.map((v, i) => { let s = 0; for (let k = 0; k < mu; k++) s += w[k] * ys[ord[k]][i] ** 2; return Math.max(1e-6, (1 - c1 - cmu) * v + c1 * (pc[i] ** 2 + (1 - hs) * cc * (2 - cc) * v) + cmu * s); });
    sigma *= Math.exp(cs / ds * (pn / chiN - 1)); sigma = Math.min(sigma, 2);
    const nfin = res.filter(r => r.fin).length;
    if (gen % 5 === 0 || gen === 1) console.log(`gen ${gen} ${((Date.now() - t0) / 60000).toFixed(1)}min best ${best.s} gen-best ${sc[ord[0]]} median ${sc[ord[lam >> 1]]} finished ${nfin}/${lam} sigma ${sigma.toFixed(3)}`);
    if (E.OUT && gen % 5 === 0) fs.writeFileSync(E.OUT, JSON.stringify({ stage: STAGE, best: best.s, x: best.x, g0, nG, nOff, kFrom, KS, off: decode(best.x).off, cma: { m, C, sigma } }));
  }
  if (best.x) {
    const fin = (await evalBatch([best.x], true))[0];
    console.log('best', best.s, fin.fin ? `finish ${fin.frames}` : 'DNF');
    if (E.OUT) { const o = { stage: STAGE, best: best.s, x: best.x, g0, nG, nOff, kFrom, KS, off: decode(best.x).off, cma: { m, C, sigma } }; if (fin.fin && E.INPUTS) { const bits = Buffer.from(fin.bits, 'base64'), ev = []; for (const [bit, key] of [[1, 'KeyW'], [2, 'KeyD'], [4, 'KeyS'], [8, 'KeyA']]) { let on = false; for (let f = 0; f < bits.length; f++) { const v = !!(bits[f] & bit); if (v !== on) { ev.push([f, key, v]); on = v; } } } ev.sort((a, b) => a[0] - b[0]); fs.writeFileSync(E.INPUTS, JSON.stringify(ev)); } fs.writeFileSync(E.OUT, JSON.stringify(o)); }
  }
  kids.forEach(k => k.kill()); process.exit(0);
})();
