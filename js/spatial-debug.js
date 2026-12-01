// Loaded only with ?spatialDebug=1. No video, landmarks or network uploads.
export function createSpatialDebug(){
 const flags=new URLSearchParams(location.search);
 const probe=flags.get('probe')==='cube';
 const handsOff=flags.get('hands')==='off';
 const correctFeatures=probe&&handsOff&&flags.get('reference')==='correct';
 const scale=flags.get('scale')==='responsive'?'responsive':'absolute';
 const limit=3600, records=new Array(limit);
 let total=0,lastSample=-Infinity,lastState='',lastFrame=null,lastTime=null,sequence=0,maxUpdateGap=0,checkpoint=0;
 let lastInference=null;
 function push(record){records[total++%limit]=record;}
 function mark(event,data={}){
  push({event,atMs:performance.now(),...data});
 }
 function snapshot(){
  const first=Math.max(0,total-limit);
  return {
   version:'0.10.3',timeOrigin:performance.timeOrigin,probe,handsOff,scale,correctFeatures,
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
  probe,handsOff,scale,correctFeatures,mark,snapshot,
  inference(ms,videoSeconds,detected){lastInference={atMs:performance.now(),ms,videoSeconds,detected};},
  frame({now,frameStartResult,reality,camera,anchor,placementFrame,stable,video,features,offset,maskVisible}){
   sequence++;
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
   lastFrame={event:'frame',sequence,atMs:now,
    sdkFrameTime:frameStartResult?.frameTime??null, maxUpdateGapMs:maxUpdateGap,status,reason,stable,sdk,
    cameraBeforeRender:cameraState,anchor:anchor?.visible?anchor.matrixWorld.toArray():null,
    features,offset,
    tiltDegrees:Math.asin(Math.max(-1,Math.min(1,-camera.matrixWorld.elements[9])))*180/Math.PI,
    relativeCamera:placementFrame.relativeTo(camera),videoSeconds:video?.currentTime??null,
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
