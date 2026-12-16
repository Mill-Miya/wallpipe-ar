// Offline replay of upstream's licensed ADVIO demo. No camera permissions.
// Usage: node tools/vio-replay-audit.mjs upstream/bindings/wasm/web/demo/advio-02.json frames.gray /path/to/visloc_wasm.mjs /path/to/visloc_wasm_bg.wasm [frames]
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const [jsonFile, rawFile, jsFile, wasmFile, max='420'] = process.argv.slice(2);
assert(jsonFile && rawFile && jsFile && wasmFile);
const demo = JSON.parse(await readFile(jsonFile,'utf8'));
const raw = await readFile(rawFile);
const {rig,frameTimes,imu} = demo;
const size=rig.width*rig.height;
assert.equal(raw.length%size,0);
const n=Math.min(Number(max),frameTimes.length,raw.length/size);
assert(Number.isInteger(n)&&n>0);
const {initSync,Vio}=await import(pathToFileURL(resolve(jsFile)).href);
initSync({module:await readFile(wasmFile)});
const ns=t=>Math.round(t*1e9);
const samples=imu.map(row=>[ns(row[0]),...row.slice(1)]);
const percentile=(xs,p)=>xs.length ? xs.slice().sort((a,b)=>a-b)[Math.min(xs.length-1,Math.floor(p*xs.length))] : null;
const approxFocal=24/43.27*1.25*Math.max(rig.width,rig.height);
const approximate={...rig,fx:approxFocal,fy:approxFocal,cx:(rig.width-1)/2,cy:(rig.height-1)/2,
  distortion:[0,0,0,0],imuFromCamera:[0,1,0,0,.02,.06,-.005],
  accelNoise:.0144,gyroNoise:.0072,accelBiasWalk:2.1e-5,gyroBiasWalk:5.1e-6,frameRateHz:30};
function replay(name,calib,offsetMs){
  const vio=new Vio(calib,undefined);
  vio.setWatchdog({enabled:true,stillStart:true});
  const frames=[],statuses={},times=[];
  let next=0,previous=null,path=0,first=null,segment=null,segments=0;
  for(let i=0;i<n;i++){
    const t=ns(frameTimes[i]+offsetMs/1000);
    while(next<samples.length&&!vio.ready(t))vio.pushImu(Float64Array.from(samples[next++]));
    if(!vio.ready(t))break;
    const started=performance.now();
    const u=vio.process(t,new Uint8Array(raw.buffer,raw.byteOffset+i*size,size));
    const ms=performance.now()-started;
    times.push(ms);statuses[u.status]=(statuses[u.status]??0)+1;
    const pose=Array.from(u.camera);
    const tracked=u.status==='track' && u.connected>0 && pose.length===7 && pose.every(Number.isFinite);
    if(tracked){
      const p=pose.slice(4);
      if(segment!==u.resets||previous===null){segments++;segment=u.resets;previous=null;}
      if(previous)path+=Math.hypot(...p.map((v,k)=>v-previous[k]));
      first??=i;previous=p;
    }else previous=null;
    frames.push({i,t,status:u.status,resets:u.resets,connected:u.connected,pose,ms});
  }
  vio.free();
  const summary={name,offsetMs,processed:frames.length,tracked:frames.filter(f=>f.status==='track'&&f.connected>0&&f.pose.length===7&&f.pose.every(Number.isFinite)).length,
    firstTrackedFrame:first,continuousSegments:segments,resetCount:Math.max(0,...frames.map(f=>f.resets??0)),
    trackedPathM:path,p50Ms:percentile(times,.5),p95Ms:percentile(times,.95),statuses};
  console.log(JSON.stringify(summary));
  return {summary,frames};
}
const cases=[replay('dataset-calibrated', {...rig,frameRateHz:30},0),
  replay('wallpipe-generic',approximate,0),replay('wallpipe-generic-minus25ms',approximate,-25),
  replay('wallpipe-generic-plus25ms',approximate,25),
  replay('wallpipe-focal26-minus25ms',{...approximate,fx:approxFocal*26/24,fy:approxFocal*26/24},-25)];
for(const c of cases) c.summary.trackingCoveragePct=100*c.summary.tracked/n;
await writeFile('vio-replay-results.json',JSON.stringify({source:demo.source,frameCount:n,notes:'No ground truth in demo JSON: coverage, path and timing are not absolute accuracy. Timings are host CPU, not iPhone.',cases},null,2));
assert(cases[0].summary.tracked>0,'Calibrated reference must produce tracked poses');
