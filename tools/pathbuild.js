// Turn a pathcma "ff" result (duty knots) into a plain input file: replays the reference with the knots and writes the key events.
// usage: node tools/pathbuild.js <knots.json {KS,off}> <out.json> [ref=inputs/summer1_opt.json]
const H = require('./hlib.js'), fs = require('fs');
(async () => {
  const s = await H.createSim(); await s.initFast();
  const L = H.load(process.argv[4] || 'inputs/summer1_opt.json'), st = H.toState(L), RB = new Uint8Array(H.N);
  for (let f = 0; f < H.N; f++) RB[f] = st.up[f] | st.right[f] << 1 | st.down[f] << 2 | st.left[f] << 3;
  const b = await s.setBase(L, 30000, 0, 0, 0, 0), k = JSON.parse(fs.readFileSync(process.argv[2]));
  const r = await s.raw({ op: 'pathRun', P: b.P, N: b.frames, off: Float32Array.from([0]), KS: k.KS, look: 60, kp: 0, kd: 0, W: 0, cap: 30000, rec: true, RB, dl: Float32Array.from(k.off) });
  const bits = r.bits, ev = [];
  for (const [bit, key] of [[1, 'KeyW'], [2, 'KeyD'], [4, 'KeyS'], [8, 'KeyA']]) { let on = false; for (let f = 0; f < bits.length; f++) { const v = !!(bits[f] & bit); if (v !== on) { ev.push([f, key, v]); on = v; } } }
  ev.sort((a, c) => a[0] - c[0]); fs.writeFileSync(process.argv[3], JSON.stringify(ev));
  console.log('replay finish', r.fin ? r.frames : 'DNF', '->', process.argv[3]);
  process.exit(0);
})();
