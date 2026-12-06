// Closed-loop path follower test: follow the reference line (+ optional offset profile) with a PD steering controller.
// usage: [KP=..] [KD=..] [LOOK=..] node tools/pathrun.js [ref=inputs/summer1_opt.json]
const H = require('./hlib.js');
(async () => {
  const s = await H.createSim(); await s.initFast();
  const ref = H.load(process.argv[2] || 'inputs/summer1_opt.json');
  const b = await s.setBase(ref, 30000, 0, 0, 0, 0), E = process.env;
  const KS = 100, off = new Float32Array(Math.ceil(b.frames / KS) + 2);
  for (const kp of (E.KP || '20').split(',')) for (const kd of (E.KD || '0').split(',')) for (const look of (E.LOOK || '120').split(',')) {
    const r = await s.raw({ op: 'pathRun', P: b.P, N: b.frames, off, KS, look: +look, kp: +kp, kd: +kd, W: 0, cap: 30000 });
    console.log(`kp ${kp} kd ${kd} look ${look}:`, r.fin ? r.frames : 'DNF', 'progress', Math.round(r.prog), '/', b.frames, r.err || '');
  }
  process.exit(0);
})();
