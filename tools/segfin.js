// Finish-ranked segment beam. Like segsearch.js, but a plan is NOT judged by its lead at the horizon: after the plan, the rest of the reference's
// key presses is replayed by track progress up to a gate TG ms further on, and the plan is scored by the time the car reaches that gate.
// A line that is slower now (e.g. at checkpoint 1) but sets up a faster later section therefore wins. The committed prefix is the first S ms of the best plans.
// usage: node tools/segfin.js <ref.json> <out.json>  env: FROM TO H S TG LAM GENS BW SIG NP
const cp = require('child_process'), fs = require('fs'), H0 = require('./hlib.js');
const E = process.env, KS = 50;
const GATE_JS = `self.__gateRun=function(m){
  const P=__C.P,RB=__C.bits,N=__C.N,F=m.from;t.HEAPU8.set(__S.snaps.get(F));
  const h={id:0,hasFinished:false,frames:F},ctl={up:false,right:false,down:false,left:false,reset:false};
  let arr2=-1,j=m.jinit===undefined?F:m.jinit,last=null,arr=-1,j0=null,jS=null;const rec=m.rec?new Uint8Array(m.cap-F+1):null,first=[];
  const near=(p,wide)=>{let bd=1e18,bj=j;const lo=Math.max(0,Math.floor(j)-(wide?400:30)),hi=Math.min(N-2,Math.floor(j)+(wide?600:90));
    for(let i=lo;i<hi;i++){const ax=P[3*i],az=P[3*i+2],bx=P[3*i+3]-ax,bz=P[3*i+5]-az,L2=bx*bx+bz*bz||1e-12;
      let u=((p[0]-ax)*bx+(p[2]-az)*bz)/L2;u=Math.max(0,Math.min(1,u));const dx=ax+u*bx-p[0],dz=az+u*bz-p[2],d=dx*dx+dz*dz;if(d<bd){bd=d;bj=i+u}}
    j=bj;return Math.sqrt(bd)};
  const sp=self.__wx&&typeof self.__wx.w==="function"?self.__wx.w():null;let crashed=null;
  try{while(!h.hasFinished&&h.frames<m.cap){
    const f=h.frames,i=f-F;let bits;
    if(m.base&&i<m.H){bits=m.base[i];const x=m.u?m.u[Math.floor(i/${KS})]:0;
      // forced steering pulses on top of the carried plan: fraction |x| of the frames, right (+) or left (-); x=0 keeps the plan exactly
      if(x!==0){m.acc=(m.acc||0)+Math.abs(x);if(m.acc>=1){m.acc-=1;bits=(bits&~10)|(x>0?2:8)}}}
    else bits=RB[Math.max(0,Math.min(N-1,Math.round(j)))];
    ctl.up=!!(bits&1);ctl.right=!!(bits&2);ctl.down=!!(bits&4);ctl.left=!!(bits&8);
    const b=n(h,ctl);h.hasFinished=Xo(new Uint8Array(b));h.frames++;last=b;if(rec)rec[i]=bits;if(i<m.ret)first.push(bits);
    const pj=j,dd=near(__pos(b),i===0&&m.jinit===undefined);if(i===0)j0=j;if(i===m.sj-1)jS=j;
    if(i>0&&(j-pj>3||dd>(j>14900?14:(m.maxd||4))||Math.abs(__pos(b)[1]-P[3*Math.round(j)+1])>(j>14900?60:(m.maxy||2.5)))){crashed='lost';break}
    if(m.gate&&arr<0&&j>=m.gate){if(__cp(b)!==m.cpG||Math.abs(__pos(b)[1]-P[3*Math.round(j)+1])>(j>14900?60:3)){crashed='badgate';break}arr=h.frames-(j-m.gate)/Math.max(1e-6,j-pj);if(!m.gate2)break}
    if(m.gate2&&arr>=0&&arr2<0&&j>=m.gate2){if(__cp(b)!==m.cpG2||Math.abs(__pos(b)[1]-P[3*Math.round(j)+1])>(j>14900?60:3)){crashed='badgate';break}arr2=h.frames-(j-m.gate2)/Math.max(1e-6,j-pj);break}
  }}catch(e){if(sp!==null)self.__wx.u(sp);crashed=String(e&&e.message||e).slice(0,100)}
  return{frames:h.frames,arr,arr2,j,j0,jS,fin:h.hasFinished&&!crashed,err:crashed,first,rec:rec?Array.from(rec.subarray(0,h.frames-F)):null};
};1`;
if (process.argv[2] === '--worker') {
  (async () => {
    const sim = await H0.createSim(); await sim.initFast();
    const ref = H0.load(process.env.REF), base = await sim.setBase(ref, 30000), FIN = base.frames, N = FIN + 3000;
    const RB = new Uint8Array(N), KB = { up: 1, right: 2, down: 4, left: 8 };
    for (const k in KB) { let on = 0, i = 0; const a = ref[k]; for (let f = 0; f < N; f++) { while (i < a.length && a[i] <= f) { on ^= 1; i++; } if (on) RB[f] |= KB[k]; } }
    await sim.raw({ op: 'ctlSetup', P: base.P, bits: RB, N: FIN });
    await sim.raw({ op: 'js', code: GATE_JS });
    const bitsToL = (b, len) => { const L = { up: [], right: [], down: [], left: [], reset: [] }, on = [0, 0, 0, 0];
      for (let f = 0; f < len; f++) for (let k = 0; k < 4; k++) { const v = (b[f] >> k) & 1; if (v !== on[k]) { L[['up', 'right', 'down', 'left'][k]].push(f); on[k] = v; } }
      return L; };
    let m0 = 0;
    process.on('message', async q => {
      if (q.t === 'line') { const b = Buffer.from(q.bits, 'base64'); m0 = q.m; await sim.setBase(bitsToL(b, q.m + 2), q.m + 1, q.m, q.m, q.m, 0); process.send({ id: q.id }); return; }
      const arg = { from: m0, cap: q.cap, gate: q.gate, H: q.H, base: q.base, u: q.u, jinit: q.jinit, sj: q.sj, cpG: q.cpG, gate2: q.gate2, cpG2: q.cpG2, ret: q.ret || 0, rec: !!q.rec };
      const r = (await sim.raw({ op: 'js', code: 'self.__gateRun(' + JSON.stringify(arg) + ')' })).r;
      process.send({ id: q.id, ...r });
    });
    process.send({ ready: true });
  })();
  return;
}
(async () => {
  const [ref, out] = [process.argv[2], process.argv[3]], NP = +(E.NP || 4), FROM = +(E.FROM || 3000), TO = +(E.TO || 14400), H = +(E.H || 1000), S = +(E.S || 250), TG = +(E.TG || 1500), TG2 = +(E.TG2 || 3000), W1 = +(E.W1 || 0.5);
  const LAM = +(E.LAM || 24), GENS = +(E.GENS || 6), BW = +(E.BW || 3), SIG = +(E.SIG || 0.1), nk = Math.ceil(H / KS), SH = S / KS;
  const sim = await H0.createSim(); await sim.initFast();
  const L0 = H0.load(ref), refBase = await sim.setBase(L0, 30000), FIN = refBase.frames, N = FIN + 3000, bits = new Uint8Array(N), KB = { up: 1, right: 2, down: 4, left: 8 };
  for (const k in KB) { let on = 0, i = 0; const a = L0[k]; for (let f = 0; f < N; f++) { while (i < a.length && a[i] <= f) { on ^= 1; i++; } if (on) bits[f] |= KB[k]; } }
  if (E.LINE) { const LL = H0.load(E.LINE); bits.fill(0); for (const k in KB) { let on = 0, i = 0; const a = LL[k]; for (let f = 0; f < N; f++) { while (i < a.length && a[i] <= f) { on ^= 1; i++; } if (on) bits[f] |= KB[k]; } } }
  const ws = [], waiters = new Map(); let nid = 1;
  for (let i = 0; i < NP; i++) { const w = cp.fork(process.argv[1], ['--worker'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, REF: ref }, execArgv: ['--max-old-space-size=2500'] });
    w.on('message', r => { if (r.id) { waiters.get(r.id)(r); waiters.delete(r.id); } }); w.ready = new Promise(res => w.once('message', res)); ws.push(w); }
  await Promise.all(ws.map(w => w.ready));
  const ask = (w, q) => new Promise(res => { const id = nid++; waiters.set(id, res); w.send({ ...q, id }); });
  const evalMany = async (qs) => { const res = new Array(qs.length); let nx = 0; await Promise.all(ws.map(async w => { for (;;) { const i = nx++; if (i >= qs.length) return; res[i] = await ask(w, qs[i]); } })); return res; };
  const sc = (r, G, G2) => { const a1 = r.arr >= 0 ? r.arr - G : 3000 + (G - r.j) * 2, a2 = G2 ? (r.arr2 >= 0 ? r.arr2 - G2 : 3000 + (G2 - r.j) * 2) : a1; return W1 * a1 + (1 - W1) * a2; };
  const planFrom = async (ln, m) => {
    const G = Math.min(FIN - 400, m + H + TG), G2 = Math.min(FIN - 300, G + TG2), cap = G2 + 1500, cpG = refBase.C[G], cpG2 = refBase.C[G2];
    await Promise.all(ws.map(w => ask(w, { t: 'line', bits: Buffer.from(ln.line.subarray(0, m + 2)).toString('base64'), m })));
    const b0 = (await evalMany([{ t: 'e', gate: G, cap, H, ret: H + S, jinit: ln.jinit, sj: S, cpG, gate2: G2, cpG2 }]))[0];
    const base = new Array(H); for (let i = 0; i < H; i++) base[i] = ln.plan ? ln.plan[S + i] : b0.first[i];
    const r0 = (await evalMany([{ t: 'e', gate: G, cap, H, base, ret: H + S, jinit: ln.jinit, sj: S, cpG, gate2: G2, cpG2 }]))[0];
    console.log("  carried-plan score", m, sc(r0, G, G2).toFixed(1), "pure replay", sc(b0, G, G2).toFixed(1));
    const mean = new Float64Array(nk), sd = new Float64Array(nk).fill(SIG), pool = [{ s: sc(r0, G, G2), plan: r0.first, jS: r0.jS }];
    for (let g = 0; g < GENS; g++) {
      const cands = []; for (let i = 0; i < LAM; i++) cands.push(Float64Array.from(mean, (x, k) => Math.max(-1, Math.min(1, x + sd[k] * (Math.random() + Math.random() + Math.random() - 1.5) * 2))));
      const res = await evalMany(cands.map(u => ({ t: 'e', gate: G, cap, H, base, u: Array.from(u), ret: H + S, jinit: ln.jinit, sj: S, cpG, gate2: G2, cpG2 }))), s2 = res.map((r, i) => ({ s: sc(r, G, G2), i })).sort((a, b) => a.s - b.s);
      for (const q of s2.slice(0, 2)) pool.push({ s: q.s, plan: res[q.i].first, jS: res[q.i].jS });
      const el = s2.slice(0, Math.max(3, LAM >> 2)); for (let k = 0; k < nk; k++) { let mu = 0; for (const e of el) mu += cands[e.i][k]; mu /= el.length; let v = 0; for (const e of el) v += (cands[e.i][k] - mu) ** 2; mean[k] = 0.5 * mean[k] + 0.5 * mu; sd[k] = Math.max(0.02, 0.6 * sd[k] + 0.4 * Math.sqrt(v / el.length) * 1.3); }
    }
    pool.sort((a, b) => a.s - b.s); const o = [], seen = new Set();
    for (const p of pool) { const key = p.plan.slice(0, S).join(','); if (seen.has(key)) continue; seen.add(key); o.push(p); if (o.length >= 2) break; }
    return o; };
  console.log(`ref finish ${FIN}`);
  let beam = [{ line: bits, plan: null }], m = FROM, last = null;
  while (m < TO) {
    const opts = [];
    for (const ln of beam) for (const o of await planFrom(ln, m)) { const nl = Uint8Array.from(ln.line); o.plan.slice(0, S).forEach((b, i) => { nl[m + i] = b; }); opts.push({ line: nl, plan: o.plan, s: o.s, jinit: o.jS }); }
    opts.sort((a, b) => a.s - b.s); beam = opts.slice(0, BW); last = beam[0];
    console.log(`m=${m} arrival vs ref at gate (ms, negative = faster): ${beam.map(b => b.s.toFixed(1)).join(' ')}`); m += S;
  }
  // finish: replay the reference by progress from the best line's state and record the inputs
  await Promise.all(ws.map(w => ask(w, { t: 'line', bits: Buffer.from(last.line.subarray(0, m + 2)).toString('base64'), m })));
  const fr = (await evalMany([{ t: 'e', gate: 0, cap: FIN + 3000, H: 0, rec: true }]))[0];
  console.log('final replay finished:', fr.fin, 'frames', fr.frames);
  const line = Uint8Array.from(last.line); fr.rec.forEach((b, i) => { line[m + i] = b; });
  const ev = []; for (const [bit, key] of [[1, 'KeyW'], [2, 'KeyD'], [4, 'KeyS'], [8, 'KeyA']]) { let on = false; for (let f = 0; f < fr.frames; f++) { const v = !!(line[f] & bit); if (v !== on) { ev.push([f, key, v]); on = v; } } }
  ev.sort((a, b) => a[0] - b[0]); fs.writeFileSync(out, JSON.stringify(ev)); ws.forEach(w => w.kill()); process.exit(0);
})();
