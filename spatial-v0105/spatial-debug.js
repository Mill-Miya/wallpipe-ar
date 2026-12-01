// Loaded only with ?spatialDebug=1. No video, landmarks or network uploads.
export function createSpatialDebug(){
 const flags=new URLSearchParams(location.search);
 const probe=flags.get('probe')==='cube';
 const handsOff=flags.get('hands')==='off';
 const scale=flags.get('scale')==='responsive'?'responsive':'absolute';
 const requested=Number(flags.get('waitFrames'));
 const warmupFrames=probe&&handsOff&&[5,10,20,30].includes(requested)?requested:10;
 const limit=3600, records=new Array(limit);
 let total=0,lastSample=-Infinity,lastState='',lastFrame=null,lastTime=null,sequence=0,maxUpdateGap=0,checkpoint=0;
 let lastInference=null,latestFrameSdk=null;
 let cameraRequestAt=null,sessionStartAt=null,cameraAttachAt=null;
 let normalRunStart=null,lastGateReadyAt=null,normalFrames=0,wasStable=false;
 let placedRelative=null;
 const pose=reality=>reality?{
  position:reality.position?{...reality.position}:null,
  rotation:reality.rotation?{...reality.rotation}:null,
  trackingStatus:reality.trackingStatus??null,
  trackingReason:reality.trackingReason??null
 }:null;
 function push(record){records[total++%limit]=record;}
 function mark(event,data={}){
  const now=performance.now();
  if(event==='camera-request'){cameraRequestAt=now;cameraAttachAt=null;}
  if(event==='session-start')sessionStartAt=now;
  if(event==='camera-attached')cameraAttachAt=now;
  if(['session-start','recenter','reset-placement'].includes(event)){
   normalRunStart=null;lastGateReadyAt=null;normalFrames=0;wasStable=false;
   placedRelative=null;
  }
  if(event==='placement'){
   placedRelative=data.relativeCamera?.position??null;
   const elapsed=since=>since===null?null:now-since;
   data={...data,warmupFrames,normalFrames,sdk:pose(latestFrameSdk),
    sinceCameraRequestMs:elapsed(cameraRequestAt),sinceSessionStartMs:elapsed(sessionStartAt),
    sinceCameraAttachMs:elapsed(cameraAttachAt),sinceNormalRunStartMs:elapsed(normalRunStart),
    sinceGateReadyMs:elapsed(lastGateReadyAt)};
  }
  push({event,atMs:now,...data});
 }
 function snapshot(){
  const first=Math.max(0,total-limit);
  return {
   version:'0.10.5',timeOrigin:performance.timeOrigin,probe,handsOff,scale,warmupFrames,worldPointsRequested:false,
   units:scale==='absolute'?'estimated-meters':'sdk-units',
   records:Array.from({length:total-first},(_,index)=>records[(first+index)%limit])
  };
 }
 const panel=document.createElement('div');
 panel.setAttribute('aria-label','空間固定の診断');
 Object.assign(panel.style,{pointerEvents:'auto',display:'flex',flexWrap:'wrap',gap:'6px'});
 function button(text,action){
  const el=document.createElement('button');
  el.className='btn';el.type='button';el.textContent=text;
  el.addEventListener('click',action);panel.appendChild(el);
 }
 button('位置を記録',()=>mark('checkpoint',{number:++checkpoint,frameSequence:lastFrame?.sequence??null}));
 button('ログを保存',()=>{
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot())],{type:'application/json'}));
  link.href=url;link.download='wallpipe-spatial-'+Date.now()+'.json';
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 });
 document.querySelector('.camera-hud').appendChild(panel);
 return Object.freeze({
  probe,handsOff,scale,warmupFrames,mark,snapshot,
  inference(ms,videoSeconds,detected){lastInference={atMs:performance.now(),ms,videoSeconds,detected};},
  frame({now,frameStartResult,reality,camera,anchor,placementFrame,stable,poseValid,video,maskVisible}){
   sequence++;
   latestFrameSdk=reality;
   if(poseValid&&reality?.trackingStatus==='NORMAL'){
    normalRunStart??=now;normalFrames++;
   }else{
    normalRunStart=null;normalFrames=0;
   }
   if(stable&&!wasStable)lastGateReadyAt=now;
   wasStable=stable;
   if(lastTime!==null)maxUpdateGap=Math.max(maxUpdateGap,now-lastTime);
   lastTime=now;
   const status=reality?.trackingStatus??null,reason=reality?.trackingReason??null;
   const state=status+'/'+reason+'/'+stable;
   if(state===lastState&&now-lastSample<100)return;
   const cameraState={position:camera.position.toArray(),rotation:camera.quaternion.toArray(),
    projection:camera.projectionMatrix.toArray(),worldMatrix:camera.matrixWorld.toArray()};
   const sdk={position:reality?.position?{...reality.position}:null,
    rotation:reality?.rotation?{...reality.rotation}:null,
    projection:reality?.intrinsics?Array.from(reality.intrinsics):null};
   const relativeCamera=placementFrame.relativeTo(camera);
   const position=relativeCamera?.position;
   const horizontalViewAngle=position?Math.atan2(position[0],position[2])*180/Math.PI:null;
   const verticalViewAngle=position?Math.atan2(position[1],Math.hypot(position[0],position[2]))*180/Math.PI:null;
   const displacementFromPlacement=position&&placedRelative?position.map((value,axis)=>value-placedRelative[axis]):null;
   lastFrame={event:'frame',sequence,atMs:now,horizontalViewAngle,verticalViewAngle,displacementFromPlacement,
    featureCount:reality?.worldPoints?.length??null,
    sdkFrameTime:frameStartResult?.frameTime??null, maxUpdateGapMs:maxUpdateGap,status,reason,stable,sdk,
    cameraBeforeRender:cameraState,anchor:anchor?.visible?anchor.matrixWorld.toArray():null,
    relativeCamera,videoSeconds:video?.currentTime??null,
    videoSize:video?[video.videoWidth,video.videoHeight]:null,
    canvasSize:[innerWidth,innerHeight],maskVisible,lastInference};
   push(lastFrame);
   lastSample=now;lastState=state;maxUpdateGap=0;
  },
  render(camera){
   if(camera&&lastFrame?.sequence===sequence){
    lastFrame.cameraAfterRender={atMs:performance.now(),worldMatrix:camera.matrixWorld.toArray(),
     projection:camera.projectionMatrix.toArray()};
   }
  },
  addProbe(THREE,anchor){
   const materials=[0xe0605a,0x822d39,0x57bd79,0x285c44,0x65aaff,0x273881]
    .map(color=>new THREE.MeshBasicMaterial({color}));
   const cube=new THREE.Mesh(new THREE.BoxGeometry(.18,.18,.18),materials);
   cube.name='wallpipe-spatial-cube';anchor.add(cube);
  }
 });
}
