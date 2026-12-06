// ASCII top-down map of a track's parts with a run's path overlaid ("*<seconds>" = first time the car is over that cell).
// Part coords from the worker are in cells: world = 5 x part coords (x, y, z), cells step 4 in x/z. Cell text = id@height.
// usage: [TRACK=slug] node tools/trackmap.js <inputs.json> <xmin> <xmax> <zmin> <zmax>      (x/z in part units, e.g. -64 -20 28 84)
const H = require('./hlib.js'), fs = require('fs'), path = require('path');
(async () => {
  const [inF, x0, x1, z0, z1] = [process.argv[2], ...process.argv.slice(3, 7).map(Number)];
  const s = await H.createSim(); await s.initFast();
  const A = path.join(__dirname, '..', 'sim_assets');
  const create = process.env.TRACK ? JSON.parse(fs.readFileSync(path.join(A, 'tracks', process.env.TRACK + '.json'))).create
    : JSON.parse(fs.readFileSync(path.join(A, 'msgs.json'))).find(m => m.messageType === 3);
  const parts = (await s.raw({ op: 'parts', trackData: create.trackData })).parts;
  const b = await s.setBase(H.load(inF), 30000), P = b.P;
  const car = {};
  for (let f = 0; f < b.frames; f += 20) { const k = Math.round((P[f * 3] / 5 + 1) / 4) * 4 + ',' + Math.round(P[f * 3 + 2] / 20) * 4; if (!car[k]) car[k] = f; }
  const cell = {}; for (const p of parts) (cell[p[0] + ',' + p[2]] = cell[p[0] + ',' + p[2]] || []).push(p[3] + '@' + p[1]);
  for (let z = z1; z >= z0; z -= 4) { let row = String(z).padStart(4) + ' '; for (let x = x0; x <= x1; x += 4) { const k = x + ',' + z; row += ((cell[k] || []).slice(0, 2).join('/') + (car[k] !== undefined ? '*' + Math.round(car[k] / 100) / 10 : '')).padEnd(11); } console.log(row); }
  console.log('     ' + Array.from({ length: (x1 - x0) / 4 + 1 }, (_, i) => String(x0 + 4 * i).padEnd(11)).join(''));
  process.exit(0);
})();
