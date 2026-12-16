/* Gesture controller for a camera-overlay experiment. No spatial hand/depth matching. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.WallPipeGesture=api;
})(typeof window!=='undefined'?window:globalThis,function(){
 'use strict';
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
 const angle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
 const deltaAngle=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
 function createState(){return{held:-1,pinched:false,rearm:false,previousAngle:0,accum:0,startValue:0,hover:-1,hoverSince:0,hoverFired:false,cooldownUntil:0};}
 function reset(state){Object.assign(state,createState());return state;}
 function nearest(point,valves,radius=72){let index=-1,best=radius;for(let i=0;i<valves.length;i++){const d=distance(point,valves[i]);if(d<best){best=d;index=i;}}return index;}
 // Image-space hand target: 65% from the wrist toward the MCP centroid.
 // Works for either hand and either palm/back facing the camera.
 function handCenter(points){
  const knuckles=[5,9,13,17];
  const weight=.65;
  const kx=knuckles.reduce((sum,i)=>sum+points[i].x,0)/4;
  const ky=knuckles.reduce((sum,i)=>sum+points[i].y,0)/4;
  return {x:points[0].x+(kx-points[0].x)*weight,
    y:points[0].y+(ky-points[0].y)*weight};
 }
 function isOpenHand(points){
  const wrist=points[0],index=points[8],indexJoint=points[6],middle=points[12],middleJoint=points[10];
  const palm=distance(points[0],points[9]);
  return palm>10 && distance(index,wrist)>distance(indexJoint,wrist)*1.08 &&
    distance(middle,wrist)>distance(middleJoint,wrist)*1.08 &&
    distance(points[4],index)>.58*palm;
 }
 function step(state,points,valves,openings,now,{gripRadius=158}={}){
  if(!points||points.length<21){
   state.rearm=state.rearm||state.pinched;
   state.held=-1;state.pinched=false;state.hover=-1;state.hoverFired=false;
   return{kind:'lost'};
  }
  const palm=distance(points[0],points[9]);
  if(!Number.isFinite(palm)||palm<7){
   step(state,null,valves,openings,now);
   return{kind:'unreliable'};
  }
  const tip={x:(points[4].x+points[8].x)/2,y:(points[4].y+points[8].y)/2};
  const close=distance(points[4],points[8]) < palm*((state.pinched||state.rearm)?.52:.36);
  if(state.rearm){
   if(close)return{kind:'pinch-outside',point:tip};
   state.rearm=false;
   return{kind:'release',index:-1,point:tip};
  }
  const rotation=angle(points[0],points[9]);
  // Projected hand/valve centers differ from physical grip points. Allow a wider,
  // but bounded, image-space interaction zone; the nearest valve wins.
  const nearby=nearest(tip,valves,Math.min(gripRadius,Math.max(92,palm*1.4)));
  if(close){
   state.hover=-1;state.hoverFired=false;
   if(!state.pinched){
    state.pinched=true;state.held=nearby;state.previousAngle=rotation;state.accum=0;
    if(nearby>=0){state.startValue=openings[nearby];return{kind:'grab',index:nearby,point:tip};}
    return{kind:'pinch-outside',point:tip};
   }
   // A pinch may begin away from a valve and move onto it while held.
   // Acquire at entry rather than requiring the user to release and retry.
   if(state.held<0&&nearby>=0){
    state.held=nearby;state.startValue=openings[nearby];
    state.previousAngle=rotation;state.accum=0;
    return{kind:'grab',index:nearby,point:tip};
   }
   if(state.held>=0){
    const delta=deltaAngle(state.previousAngle,rotation);
    if(Math.abs(delta)>.035){
     state.previousAngle=rotation;
     // A sudden palm-axis flip is usually a landmark tracking discontinuity.
     if(Math.abs(delta)<Math.PI*.6)state.accum+=delta;
    }
    const range=Math.PI/2;
    state.accum=clamp(state.accum,-state.startValue*range,(1-state.startValue)*range);
    const value=clamp(state.startValue+state.accum/range,0,1);
    return{kind:'rotate',index:state.held,value,point:tip};
   }
   return{kind:'pinch-outside',point:tip};
  }
  if(state.pinched){const released=state.held;state.held=-1;state.pinched=false;state.hover=-1;return{kind:'release',index:released,point:tip};}
  const center=handCenter(points);
  if(now<state.cooldownUntil)return{kind:'cooldown',point:center};
  const hover=isOpenHand(points)?nearest(center,valves,Math.min(gripRadius,Math.max(92,palm*1.4))):-1;
  if(hover!==state.hover){state.hover=hover;state.hoverSince=now;state.hoverFired=false;}
  if(hover>=0){
   const elapsed=now-state.hoverSince;
   if(elapsed>=1400&&!state.hoverFired){
    state.hoverFired=true;state.cooldownUntil=now+900;
    return{kind:'dwell-toggle',index:hover,value:openings[hover]>.5?0:1,point:center};
   }
   return{kind:'hover',index:hover,progress:clamp(elapsed/1400,0,1),point:center};
  }
  return{kind:'tracking',point:center};
 }
 return Object.freeze({createState,reset,step,nearest,deltaAngle,isOpenHand,handCenter});
});
