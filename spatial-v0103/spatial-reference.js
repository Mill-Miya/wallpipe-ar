/* Compare repeated SDK point IDs against a fixed pre-placement reference.
 * This measures only coherent translations in SDK coordinates. It cannot
 * reconstruct a map, infer physical ground truth or identify a relocalization. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.WallPipeSpatialReference=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const SAMPLE_MS=140,MAX_POINTS=768,MIN_MATCHES=10,MAX_AGE_MS=6000;
 const finite=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z);
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
 function median(values){
  values.sort((a,b)=>a-b);
  const mid=values.length>>1;
  return values.length%2?values[mid]:(values[mid-1]+values[mid])/2;
 }
 function spread(points){
  const dims=['x','y','z'];
  return dims.map(axis=>Math.max(...points.map(p=>p[axis]))-Math.min(...points.map(p=>p[axis])))
   .sort((a,b)=>b-a);
 }
 function estimate(pairs,unit){
  if(pairs.length<MIN_MATCHES)return {kind:'few-matches',matches:pairs.length};
  const deltas=pairs.map(({before,after})=>({x:after.x-before.x,y:after.y-before.y,z:after.z-before.z}));
  const shift={x:median(deltas.map(p=>p.x)),y:median(deltas.map(p=>p.y)),z:median(deltas.map(p=>p.z))};
  const residuals=deltas.map(p=>distance(p,shift));
  const inliers=pairs.filter((_,index)=>residuals[index]<unit*.025);
  const residual=median(residuals);
  const [width,height]=inliers.length?spread(inliers.map(pair=>pair.before)):[0,0];
  const magnitude=Math.hypot(shift.x,shift.y,shift.z);
  const evidence={matches:pairs.length,inliers:inliers.length,residual,width,height,shift};
  if(inliers.length<MIN_MATCHES||inliers.length<pairs.length*.8||width<unit*.26||height<unit*.10){
   return {kind:'inconsistent',...evidence};
  }
  if(magnitude>unit*.35)return {kind:'large-shift',...evidence};
  return {kind:'coherent',...evidence};
 }
 function create(){
  let lastSample=-Infinity,reference=null,unit=1,accepted={x:0,y:0,z:0},pending=null,confirmations=0;
  const seen=new Map(),headings=new Set();
  function reset(){
   lastSample=-Infinity;reference=null;seen.clear();headings.clear();
   accepted={x:0,y:0,z:0};pending=null;confirmations=0;
  }
  function capture(now,placementDistance){
   unit=placementDistance;
   reference=new Map();
   for(const [id,point] of seen){
    if(point.count>=3&&now-point.time<=MAX_AGE_MS)reference.set(id,point.position);
   }
   pending=null;confirmations=0;
   return {points:reference.size,headingBins:headings.size};
  }
  function sample({now,normal,points,rotation}){
   if(!normal){pending=null;confirmations=0;return null;}
   if(now-lastSample<SAMPLE_MS)return null;
   const consecutive=now-lastSample<=SAMPLE_MS*3;
   lastSample=now;
   const current=new Map();
   if(Array.isArray(points)){
    for(const point of points){
     if((typeof point?.id!=='number'&&typeof point?.id!=='string')||!finite(point.position))continue;
     if(Number.isFinite(point.confidence)&&point.confidence<=0)continue;
     const {x,y,z}=point.position;
     current.set(point.id,{x,y,z});
     if(current.size>=MAX_POINTS)break;
    }
   }
   if(!reference){
    if(rotation){
     const {x,y,z,w}=rotation;
     const fx=-2*(x*z+w*y),fz=-(1-2*(x*x+y*y));
     if(Math.hypot(fx,fz)>.35)headings.add(Math.floor((Math.atan2(fx,-fz)+Math.PI)/(Math.PI/6))%12);
    }
    for(const [id,p] of current){
     const last=seen.get(id);
     const consistent=last&&now-last.time<=MAX_AGE_MS&&distance(last.position,p)<.055;
     if(seen.size>=MAX_POINTS&&!last)seen.delete(seen.keys().next().value);
     seen.delete(id);
     seen.set(id,{position:p,time:now,count:consistent?last.count+1:1});
    }
    return {kind:'scanning',available:current.size,headingBins:headings.size};
   }
   const pairs=[];
   for(const [id,after] of current){
    const before=reference.get(id);
    if(before)pairs.push({before,after});
   }
   const result=estimate(pairs,unit);
   if(result.kind!=='coherent'||distance(accepted,result.shift)<unit*.04){
    pending=null;confirmations=0;
   }else if(consecutive&&pending&&distance(pending,result.shift)<unit*.018){
    if(++confirmations>=3){
     accepted={...result.shift};pending=null;confirmations=0;
     return {...result,available:current.size,correction:accepted};
    }
   }else{
    pending=result.shift;confirmations=1;
   }
   return {...result,available:current.size};
  }
  return Object.freeze({reset,capture,sample});
 }
 return Object.freeze({create,estimate});
});
