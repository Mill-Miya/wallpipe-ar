// Loaded only with ?spatialDebug=1. No video, landmarks or network uploads.
export function createSpatialDebug(){
 const flags=new URLSearchParams(location.search);
 const probe=flags.get('probe')==='cube';
 const handsOff=flags.get('hands')==='off';
 const scale=flags.get('scale')==='responsive'?'responsive':'absolute';
 const requested=flags.get('placement');
 const placementMode=['early','manual'].includes(requested)?requested:'baseline';
 const visibility=placementMode==='early'&&flags.get('visibility')==='pose'?'pose':'gate';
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
  push({event,atMs:performance.now(),...data});
 }
 function snapshot(){
  const first=Math.max(0,total-limit);
  return {
   version:'0.10.6',timeOrigin:performance.timeOrigin,probe,handsOff,scale,placementMode,visibility,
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
  probe,handsOff,scale,placementMode,visibility,mark,snapshot,
  inference(ms,videoSeconds,detected){lastInference={atMs:performance.now(),ms,videoSeconds,detected};},
  frame({now,frameStartResult,reality,camera,anchor,placementFrame,stable,poseValid,video,maskVisible}){
   sequence++;
   if(lastTime!==null)maxUpdateGap=Math.max(maxUpdateGap,now-lastTime);
   lastTime=now;
   const status=reality?.trackingStatus??null,reason=reality?.trackingReason??null;
   latestReality=reality;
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
