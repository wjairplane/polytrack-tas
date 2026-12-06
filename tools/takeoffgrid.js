// Takeoff-state grid: take the reference car at frame F (default 15000, just before the Summer 1 jump), perturb its
// speed / heading / sideways position directly in the physics heap, play the reference inputs to the finish and
// record whether the run finishes and when. Maps which takeoff states land the jump, and which of them are fastest.
// Heap layout (found by scanning): car body at O = position (3 floats), +16 velocity, +196 working velocity,
// 3x4 rotation matrices at O-112 and O-48 (columns are the car's axes), position copy at O-64.
// usage: [TRACK=..] [F=15000] [O=23342548] [SP=-2,-1,0,1,2] [YAW=-1.5,..] [LAT=-2,..] [OUT=file.json] node tools/takeoffgrid.js [ref=inputs/summer1_opt.json]
const H = require('./hlib.js'), fs = require('fs');
const E = process.env, list = (v, d) => (v || d).split(',').map(Number);
(async () => {
  const s = await H.createSim(); await s.initFast();
  const ref = H.load(process.argv[2] || 'inputs/summer1_opt.json');
  const F = +(E.F || 15000), O = +(E.O || 23342548);
  const SP = list(E.SP, '-2,-1,0,1,2'), YAW = list(E.YAW, '-1.5,-1,-0.5,0,0.5,1,1.5'), LAT = list(E.LAT, '-2,-1.5,-1,-0.5,0,0.5,1,1.5,2');
  const code = `(function(){const L=${JSON.stringify(ref)},O=${O},F=${F};
    const dv=()=>new DataView(t.HEAPU8.buffer),f=o=>dv().getFloat32(o,true),w=(o,v)=>dv().setFloat32(o,v,true);
    function pert(sp,yaw,lat){const c=Math.cos(yaw),s=Math.sin(yaw);
      for(const base of [O-112,O-48])for(let j=0;j<3;j++){const r0=f(base+4*j),r2=f(base+32+4*j);w(base+4*j,c*r0+s*r2);w(base+32+4*j,-s*r0+c*r2)}
      for(const VO of [O+16,O+196]){const vx=f(VO)*sp,vy=f(VO+4)*sp,vz=f(VO+8)*sp;w(VO,c*vx+s*vz);w(VO+4,vy);w(VO+8,-s*vx+c*vz)}
      const nx=f(O+16),nz=f(O+24),n=Math.hypot(nx,nz),rx=nz/n,rz=-nx/n;
      for(const p of [O-64,O]){w(p,f(p)+lat*rx);w(p+8,f(p+8)+lat*rz)}}
    return function(sp,yaw,lat,cap){t.HEAPU8.set(__S.zero);const h={id:0,hasFinished:false,frames:0};__go(L,h,F,false);
      pert(sp,yaw,lat);const r=__go(L,h,cap,false);return {frames:h.frames,fin:h.hasFinished,pos:r.pos,speed:r.speed}}})()`;
  const res = [];
  await s.raw({ op: 'js', code: 'self.__tg=' + code });
  for (const sp of SP) for (const yaw of YAW) for (const lat of LAT) {
    const r = await s.raw({ op: 'js', code: `self.__tg(${1 + sp / 100},${yaw * Math.PI / 180},${lat},${H.N})` });
    if (r.err) { console.log(r.err); process.exit(1); }
    const v = r.r; res.push({ sp, yaw, lat, fin: v.fin ? v.frames : null, frames: v.frames, pos: v.pos.map(x => +x.toFixed(1)) });
    console.log(`sp ${sp} yaw ${yaw} lat ${lat}:`, v.fin ? v.frames : 'DNF', v.pos.map(x => x.toFixed(0)).join(','));
  }
  if (E.OUT) fs.writeFileSync(E.OUT, JSON.stringify(res));
  process.exit(0);
})();
