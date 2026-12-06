// Does steering feedback onto the reference line (worker 'pathRun' kl/kh) make the run robust to early perturbations?
// Random steering-duty perturbations (sigma SIG) in the window A..B ms, feedback from frame B on; reports how many still finish.
// usage: [A=0 B=8000 SIG=0.01 N=24 KL=0,0.5,2 KH=0,5,20] node tools/fbtest.js [ref=inputs/summer1_opt.json]
const H = require('./hlib.js'), E = process.env;
(async () => {
  const s = await H.createSim(); await s.initFast();
  const L = H.load(process.argv[2] || 'inputs/summer1_opt.json'), st = H.toState(L), RB = new Uint8Array(H.N);
  for (let f = 0; f < H.N; f++) RB[f] = st.up[f] | st.right[f] << 1 | st.down[f] << 2 | st.left[f] << 3;
  const b = await s.setBase(L, 30000, 0, 0, 0, 0), KS = 100, A = +(E.A || 0), B = +(E.B || 8000), SIG = +(E.SIG || 0.01), N = +(E.N || 24);
  let rs = 12345; const rnd = () => (rs = (rs * 1103515245 + 12345) % 2147483648) / 2147483648, gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  const pert = Array.from({ length: N }, () => { const o = new Float32Array(Math.ceil(b.frames / KS) + 2); for (let k = A / KS; k < B / KS; k++) o[k] = SIG * gauss(); return o; });
  for (const kl of (E.KL || '0,0.5,2').split(',')) for (const kh of (E.KH || '0,5,20').split(',')) {
    const t = []; let fin = 0, prog = 0;
    for (const dl of pert) { const r = await s.raw({ op: 'pathRun', P: b.P, N: b.frames, off: Float32Array.from([0]), KS, look: 60, kp: 0, kd: 0, W: 0, cap: 30000, RB, dl, kl: +kl, kh: +kh, fbFrom: +(E.FB ?? B) }); if (r.fin) { fin++; t.push(r.frames); } prog += r.prog; }
    t.sort((a, c) => a - c);
    console.log(`kl ${kl} kh ${kh}: finished ${fin}/${N}, best ${t[0] ?? '-'}, median ${t[t.length >> 1] ?? '-'}, mean progress ${Math.round(prog / N)}`);
  }
  process.exit(0);
})();
