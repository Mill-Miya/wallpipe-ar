// Loaded only with ?spatialDebug=1. No video, landmarks or network uploads.
export function createSpatialDebug(){
 const flags=new URLSearchParams(location.search);
 const probe=flags.get('probe')==='cube';
 const handsOff=flags.get('hands')==='off';
 const scale=flags.get('scale')==='responsive'?'responsive':'absolute';
 const requested=flags.get('placement');
 const placementMode=['early','manual'].includes(requested)?requested:'baseline';
 const visibility=placementMode==='early'&&flags.get('visibility')==='pose'?'pose':'gate';
 const requestedDistance=Number(flags.get('distance'));
 const testDistance=probe&&handsOff&&scale==='absolute'&&[.8,1.3,2].includes(requestedDistance)?requestedDistance:null;
 const stationary=probe&&handsOff&&flags.get('stationary')==='1';
 const fixedTravel=.5;
 let stationaryStart=null,previousStationaryFrame=null,center=null;
 let travelStart=null,placementRecord=null;
 const travelStatuses=new Set();
 const limit=3600, records=new Array(limit);
 let total=0,lastSample=-Infinity,lastState='',lastFrame=null,lastTime=null,sequence=0,maxUpdateGap=0,checkpoint=0;
 let lastInference=null,latestReality=null;
 let lastTracking=null,lastSdkPosition=null;
 function push(record){records[total++%limit]=record;}
 function mark(event,data={}){
  if(event==='placement')data={...data,sdk:latestReality?{
   position:latestReality.position?{...latestReality.position}:null,
   rotation:latestReality.rotation?{...latestReality.rotation}:null,
   projection:latestReality.intrinsics?Array.from(latestReality.intrinsics):null,
   status:latestReality.trackingStatus??null,reason:latestReality.trackingReason??null
  }:null};
  if(event==='session-start'||event==='recenter'){lastTracking=null;lastSdkPosition=null;latestReality=null;}
  if(['session-start','recenter','reset-placement','session-end','placement'].includes(event)){
   travelStart=null;travelStatuses.clear();
   stationaryStart=null;previousStationaryFrame=null;
   if(stationaryButton){stationaryButton.textContent='静止試験を開始';stationaryStatus.textContent='';}
   placementRecord=event==='placement'?{...data,atMs:performance.now()}:null;
   if(testButton){testButton.textContent='50 cm試験の開始点';readout.textContent='';}
  }
  push({event,atMs:performance.now(),...data});
 }
 function snapshot(){
  const first=Math.max(0,total-limit);
  return {
   version:'0.10.8',timeOrigin:performance.timeOrigin,probe,handsOff,scale,placementMode,visibility,testDistance,stationary,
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
  el.addEventListener('click',action);panel.appendChild(el);return el;
 }
 button('位置を記録',()=>mark('checkpoint',{number:++checkpoint,frameSequence:lastFrame?.sequence??null}));
 button('ログを保存',()=>{
  const link=document.createElement('a');
  const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot())],{type:'application/json'}));
  link.href=url;link.download='wallpipe-spatial-'+Date.now()+'.json';
  document.body.appendChild(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
 });
 const readout=document.createElement('div');
 readout.setAttribute('role','status');
 readout.style.background='var(--paper)';
 readout.style.fontSize='12px';
 const testButton=testDistance?button('50 cm試験の開始点',()=>{
  const frame=lastFrame;
  if(!placementRecord||!frame?.relativeCamera||!frame.poseValid||!frame.displayed||
     performance.now()-frame.atMs>350||frame.atMs<placementRecord.atMs||
     !frame.cameraAfterRender?.relativeCamera?.position.every(Number.isFinite)||!window.WallPipeSpatialPose.validPosition(frame.sdk.position)){
   readout.textContent='配置後、立方体を表示した状態で静止してください。';
   return;
  }
  if(!travelStart){
   travelStart=frame;travelStatuses.clear();travelStatuses.add(frame.status);
   testButton.textContent='50 cm移動後を記録';
   readout.textContent='対象の正面から、床の目印に沿って右へ50 cm移動してください。';
   return;
  }
  if(frame.sequence===travelStart.sequence)return;
  if(frame.anchor.some((value,i)=>value!==travelStart.anchor[i])){
   travelStart=null;testButton.textContent='50 cm試験の開始点';
   readout.textContent='配置行列が変わりました。開始点を記録し直してください。';
   return;
  }
  const measurement=window.WallPipeSpatialPose.compareLateralTravel(travelStart,frame,fixedTravel);
  mark('measured-lateral-travel',{...measurement,startSequence:travelStart.sequence,endSequence:frame.sequence,
   startStatus:travelStart.status,endStatus:frame.status,statuses:[...travelStatuses],
   startCamera:travelStart.cameraAfterRender.worldMatrix,endCamera:frame.cameraAfterRender.worldMatrix,
   anchor:frame.anchor,placement:placementRecord,startSdk:travelStart.sdk.position,endSdk:frame.sdk.position});
  readout.textContent='SDK横移動 '+(measurement.sdkLateral*100).toFixed(1)+' cm（実測比 '+
   (measurement.sdkLateralRatio*100).toFixed(0)+'%）／ 観察角 '+measurement.observedAngle.toFixed(1)+'°';
  travelStart=null;testButton.textContent='50 cm試験の開始点';
 }):null;
 const stationaryStatus=document.createElement('div');
 stationaryStatus.setAttribute('role','status');
 stationaryStatus.style.background='var(--paper)';
 stationaryStatus.style.fontSize='12px';
 const usableStationaryFrame=frame=>frame?.poseValid&&frame.anchor&&frame.cameraAfterRender?.rotation;
 const summarize=(event,start,end)=>mark(event,{
  ...window.WallPipeSpatialPose.compareStationaryFrames(start,end),
  startSequence:start.sequence,endSequence:end.sequence,
  startSdk:start.sdk,endSdk:end.sdk,
  startRender:start.cameraAfterRender,endRender:end.cameraAfterRender,
  startAnchor:start.anchor,endAnchor:end.anchor
 });
 const stationaryButton=stationary?button('静止試験を開始',()=>{
  const frame=lastFrame;
  if(!placementRecord||!usableStationaryFrame(frame)||frame.atMs<placementRecord.atMs||
     performance.now()-frame.atMs>350||(!stationaryStart&&!frame.displayed)){
   stationaryStatus.textContent='配置後、有効な姿勢のフレームを待ってください。';
   return;
  }
  if(!stationaryStart){
   stationaryStart=previousStationaryFrame=frame;
   mark('stationary-start',{sequence:frame.sequence,status:frame.status});
   stationaryButton.textContent='静止試験を終了';
   stationaryStatus.textContent='スマートフォンを動かさずに追跡状態と立方体を観察してください。';
  }else if(frame.sequence!==stationaryStart.sequence){
   summarize('stationary-window',stationaryStart,frame);
   stationaryStart=previousStationaryFrame=null;
   stationaryButton.textContent='静止試験を開始';
   stationaryStatus.textContent='静止区間を記録しました。「ログを保存」で取り出せます。';
  }
 }):null;
 if(stationaryButton)panel.appendChild(stationaryStatus);
 if(testButton)panel.appendChild(readout);
 document.querySelector('.camera-hud').appendChild(panel);
 return Object.freeze({
  probe,handsOff,scale,placementMode,visibility,testDistance,mark,snapshot,
  inference(ms,videoSeconds,detected){lastInference={atMs:performance.now(),ms,videoSeconds,detected};},
  frame({now,frameStartResult,reality,camera,anchor,placementFrame,stable,poseValid,video,maskVisible}){
   sequence++;
   if(lastTime!==null)maxUpdateGap=Math.max(maxUpdateGap,now-lastTime);
   lastTime=now;
   const status=reality?.trackingStatus??null,reason=reality?.trackingReason??null;
   latestReality=reality;
   if(travelStart)travelStatuses.add(status);
   const sdkPosition=poseValid?reality.position:null;
   if(status!==lastTracking){
    if(lastTracking!==null){
     const delta=sdkPosition&&lastSdkPosition?[
      sdkPosition.x-lastSdkPosition[0],sdkPosition.y-lastSdkPosition[1],sdkPosition.z-lastSdkPosition[2]
     ]:null;
     push({event:'tracking-transition',atMs:now,from:lastTracking,to:status,reason,
      sdkPositionDelta:delta,displayed:Boolean(anchor?.visible)});
    }
    lastTracking=status;
   }
   if(sdkPosition){
    lastSdkPosition??=[0,0,0];
    lastSdkPosition[0]=sdkPosition.x;lastSdkPosition[1]=sdkPosition.y;lastSdkPosition[2]=sdkPosition.z;
   }else lastSdkPosition=null;
   const state=status+'/'+reason+'/'+stable+'/'+Boolean(anchor?.visible)+'/'+poseValid;
   if(state===lastState&&now-lastSample<100)return;
   const cameraState={position:camera.position.toArray(),rotation:camera.quaternion.toArray(),
    projection:camera.projectionMatrix.toArray(),worldMatrix:camera.matrixWorld.toArray()};
   const sdk={position:reality?.position?{...reality.position}:null,
    rotation:reality?.rotation?{...reality.rotation}:null,
    projection:reality?.intrinsics?Array.from(reality.intrinsics):null};
   const relativeCamera=placementFrame.relativeTo(camera);
   const position=relativeCamera?.position;
   const horizontalViewAngle=position?Math.atan2(position[0],position[2])*180/Math.PI:null;
   lastFrame={event:'frame',sequence,atMs:now,horizontalViewAngle,
    poseValid,displayed:Boolean(anchor?.visible),
    sdkFrameTime:frameStartResult?.frameTime??null, maxUpdateGapMs:maxUpdateGap,status,reason,stable,sdk,
    cameraBeforeRender:cameraState,anchor:relativeCamera&&anchor?anchor.matrixWorld.toArray():null,
    relativeCamera,videoSeconds:video?.currentTime??null,
    videoSize:video?[video.videoWidth,video.videoHeight]:null,
    canvasSize:[innerWidth,innerHeight],maskVisible,lastInference};
   push(lastFrame);
   lastSample=now;lastState=state;maxUpdateGap=0;
  },
  render(camera,placementFrame,anchor){
   if(camera&&lastFrame?.sequence===sequence){
    lastFrame.cameraAfterRender={atMs:performance.now(),worldMatrix:camera.matrixWorld.toArray(),
     projection:camera.projectionMatrix.toArray()};
    if(testDistance)lastFrame.cameraAfterRender.relativeCamera=placementFrame.relativeTo(camera);
    if(stationary&&lastFrame.poseValid&&lastFrame.anchor&&anchor&&window.WallPipeSpatialPose.validFrame({
     position:camera.position,rotation:camera.quaternion,intrinsics:camera.projectionMatrix.elements
    })){
     center??=camera.position.clone();
     center.setFromMatrixPosition(anchor.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
     lastFrame.cameraAfterRender.rotation=camera.quaternion.toArray();
     lastFrame.cameraAfterRender.screenCenter=center.z<0?
      center.applyMatrix4(camera.projectionMatrix).toArray().slice(0,2):null;
     if(stationaryStart&&previousStationaryFrame&&(
      lastFrame.status!==previousStationaryFrame.status||lastFrame.reason!==previousStationaryFrame.reason
     )){
      summarize('stationary-transition',previousStationaryFrame,lastFrame);
     }
     if(stationaryStart)previousStationaryFrame=lastFrame;
    }else if(stationaryStart){
     previousStationaryFrame=null;
    }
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
