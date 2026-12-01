/* WallPipe AR: 8th Wall world tracking + MediaPipe hand tracking, one camera feed.
 * The model is placed once in world coordinates, not drawn as a 2D camera overlay.
 * Image-space hand/valve interaction is approximate, not 3D collision detection.
 */
const THREE=window.THREE, Engine=window.WallPipeEngine, Gestures=window.WallPipeGesture;
const HandMap=window.WallPipeHandScreenMap, TrackingGate=window.WallPipeTrackingGate, ValveAssets=window.WallPipeValveAssets,PipeAssets=window.WallPipePipeAssets,HandDepthMask=window.WallPipeHandDepthMask, HandLoader=window.WallPipeHandModelLoader,ValveMount=window.WallPipeValvePlacement,FlowVisuals=window.WallPipeFlowVisuals;
if(!THREE||!Engine||!Gestures||!HandMap||!TrackingGate||!ValveAssets||!PipeAssets||!HandDepthMask||!HandLoader||!ValveMount||!FlowVisuals)throw new Error('Missing WallPipe dependencies or mesh loaders');
const $=id=>document.getElementById(id);
const Spatial=window.WallPipeSpatialPose;
const debug=window.WallPipeSpatialDebug;
const placementFrame=Spatial.createPlacementFrame(THREE);
const inverseProjection=new THREE.Matrix4();
const initialOrigin=()=>({origin:{x:0,y:1.6,z:0},facing:{x:0,y:0,z:0,w:1}});
const ui={app:$('app'),stage:$('stage'),canvas:$('arCanvas'),reset:$('reset'),collapse:$('collapse'),valveControls:$('valveControls'),preview:$('preview'),status:$('status'),statusText:$('statusText'),info:$('info'),hand:$('handState'),pointer:$('pointer'),opening:$('opening'),openingOut:$('openingOut'),select:$('valveSelect'),toggle:$('toggle'),summary:$('flowSummary'),quick:$('quickAction'),alignment:$('handTransform'),handRetry:$('handRetry'),rescan:$('rescan'),trackingDetails:$('trackingDetails'),handHud:$('handHud'),scale:$('placeScale'),scaleOut:$('placeScaleOut'),distance:$('placeDistance'),distanceOut:$('placeDistanceOut'),height:$('placeHeight'),heightOut:$('placeHeightOut'),reticle:$('targetReticle'),occlusion:$('handOcclusion'),occlusionToggle:$('handOcclusionToggle'),presetExplore:$('presetExplore'),presetOverview:$('presetOverview'),handFailureDetails:$('handFailureDetails')};
if(debug?.testDistance){
 ui.distance.value=String(debug.testDistance);
 ui.distanceOut.textContent=debug.testDistance.toFixed(1)+'m';
}
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
let started=false,scene=null,camera=null,anchor=null,video=null,ownedVideo=null,tracking=false,lastTracking='',lastReason='';
let mode='water',network=null,openings=[1,1,1],selected=0,modelReady=false,landmarker=null,loadingHand=false;
let valves=[],flowDisplay=null,gesture=Gestures.createState(),lastInference=0,lastMessage='',handInitFailed=false,valveRevision=0,occlusionFault=false,handDepthMask=null,lastMaskUpdate=0,handGeneration=0,handTimer=0,handSampleDelay=230,slowFrames=0,fatalError=false,trackingSlow=false;
let engineChecked=false,deviceSupported=false,trackingTimeout;
let forcedPlacement=false;
const placementMode=debug?.placementMode??'baseline';
const poseVisibility=placementMode==='early'&&debug?.visibility==='pose';
let lastValidPoseAt=-Infinity,validPlacementPose=false;
function renderedPoseIsValid(){
 return camera&&Spatial.validFrame({position:camera.position,rotation:camera.quaternion,
  intrinsics:camera.projectionMatrix.elements});
}
function hasFreshPlacementPose(){
 return validPlacementPose&&performance.now()-lastValidPoseAt<=350;
}

let poseOrigin=null,poseRotation=null,lastPoseDisplay=0;
let xrLights=[];
function updatePoseReadout(reality,now){
 const hud=$('positionHud');
 hud.hidden=false;
 if(!Spatial.validPosition(reality?.position)){
  hud.textContent='位置データを待っています';
  return;
 }
 if(!poseOrigin){poseOrigin=camera.position.clone();poseRotation=camera.quaternion.clone();}
 if(lastPoseDisplay&&now-lastPoseDisplay<300)return;
 lastPoseDisplay=now;
 const horizontalShift=Math.hypot(camera.position.x-poseOrigin.x,camera.position.z-poseOrigin.z);
 const verticalShift=camera.position.y-poseOrigin.y;
 const poseTurn=poseRotation.angleTo(camera.quaternion)*180/Math.PI;
 const status=reality.trackingStatus==='NORMAL'?'正常（NORMAL）':reality.trackingStatus==='LIMITED'?'制限あり（LIMITED）':'初期化中';
 const meters=debug?.scale!=='responsive';
 const unit=meters?' cm':' SDK単位',factor=meters?100:1;
 hud.textContent='水平 '+(horizontalShift*factor).toFixed(meters?1:3)+unit+' ／ 上下 '+(verticalShift*factor).toFixed(meters?1:3)+unit+
  ' ／ 向き '+Math.round(poseTurn)+'° ／ 追跡 '+status;
}

const desktopPreview=window.WallPipeDesktopPreview===true;
const trackingGate=TrackingGate.createState();
const colorByMode={water:0x2b8ea1,air:0x368d74,plant:0xb37a38};
function state(status,message){if(ui.status.dataset.status!==status||ui.statusText.textContent!==message){ui.status.dataset.status=status;ui.statusText.textContent=message;}}
function failAR(message,error){
 const shouldStop=started&&!fatalError&&!desktopPreview;
 fatalError=true;tracking=false;
 stopHandSampling();
 clearHandOcclusion();
 showHandPoint(null,'');
 Gestures.reset(gesture);
 clearTimeout(trackingTimeout);
 state('error','ARを開始・続行できません');
 info(message);
 ui.trackingDetails.textContent='AR処理が停止しました。再起動ボタンから復旧できます。';
 updateQuickAction();
 if(error)console.error(error);
 if(shouldStop)stopXRSession();
}
function stopXRSession(){
 try{window.XR8?.stop?.();}catch(error){console.warn('AR camera stop failed',error);}
}
function info(message){if(message!==lastMessage){ui.info.textContent=message;lastMessage=message;}}
function handStatus(kind,message){if(ui.handHud.dataset.state!==kind||ui.handHud.textContent!==message){ui.handHud.dataset.state=kind;ui.handHud.textContent=message;}}
function clearHandOcclusion(){handDepthMask?.clear();lastMaskUpdate=0;}
function disposeHandOcclusion(){
 clearHandOcclusion();
 handDepthMask?.dispose();
 handDepthMask=null;
}
function paintHandOcclusion(points,rect){
 if(!ui.occlusionToggle.checked||occlusionFault||!handDepthMask){clearHandOcclusion();return;}
 try{
  if(handDepthMask.update(points,rect))lastMaskUpdate=performance.now();
  else clearHandOcclusion();
 }catch(err){
  occlusionFault=true;ui.occlusionToggle.checked=false;clearHandOcclusion();
  ui.hand.textContent='手の3D遮蔽を無効化しました。ジェスチャー操作は利用できます。';
  console.warn('Hand depth-only mask disabled',err);
 }
}
function releaseValveInstance(root){
 if(!root)return;
 const geometries=new Set(),materials=new Set();
 root.traverse(o=>{
  if(!o.isMesh)return;
  if(o.geometry)geometries.add(o.geometry);
  for(const mat of (Array.isArray(o.material)?o.material:[o.material]))if(mat)materials.add(mat);
 });
 for(const g of geometries)g.dispose();
 for(const m of materials)m.dispose();
}
function releaseAnchorResources(keepAnchor=false){
 flowDisplay?.dispose();flowDisplay=null;
 if(!anchor)return;
 const group=anchor;
 // The pipe-kit geometries are cached across sessions. Never dispose them
 // when destroying an instance, only the per-instance materials.
 const pipe=group.userData.pipeAssetRoot;
 if(pipe){group.remove(pipe);for(const m of group.userData.pipeAssetMaterials||[])m.dispose();}
 for(const valveRoot of group.userData.valveAssetRoots||[]){
  valveRoot.parent?.remove(valveRoot);
  releaseValveInstance(valveRoot);
 }
 const geoms=new Set(),mats=new Set();
 group.traverse(obj=>{
  if(!obj.isMesh&&!obj.isSprite)return;
  if(obj.geometry)geoms.add(obj.geometry);
  for(const material of(Array.isArray(obj.material)?obj.material:[obj.material]))
   if(material)mats.add(material);
 });
 for(const g of geoms)g.dispose();
 for(const m of group.userData.materials||[])mats.add(m);
 for(const m of mats)m.dispose();
 for(const t of group.userData.textures||[])t.dispose();
 for(const child of [...group.children])group.remove(child);
 for(const key of ['pipeAssetRoot','pipeAssetMaterials','valveAssetRoots','materials','textures'])delete group.userData[key];
 if(!keepAnchor){group.parent?.remove(group);anchor=null;}
}
function stopHandSampling(){
 if(handTimer){clearTimeout(handTimer);handTimer=0;}
}
function scheduleHandSampling(){
 stopHandSampling();
 if(!started||!video||!landmarker||!modelReady||(!tracking&&!forcedPlacement)||fatalError||document.hidden)return;
 const delay=Math.max(0,handSampleDelay-(performance.now()-lastInference));
 handTimer=setTimeout(()=>{
  handTimer=0;
  sampleHand();
  scheduleHandSampling();
 },delay);
}
function updateQuickAction(){
 let phase = 'loading';
 let label = 'ARカメラを開始';
 let disabled = true;
 if(fatalError){
  phase='error';label='ページを再読み込み';disabled=false;
 }else if(!started && engineChecked){
  phase=deviceSupported?'idle':'unsupported';disabled=!deviceSupported;
 }else if(started && modelReady){
  phase='placed';label='';
 }else if(started&&placementMode==='early'&&hasFreshPlacementPose()){
  phase='place';label='この向きに早期配置';disabled=false;
 }else if(started&&placementMode==='baseline'&&tracking){
  phase='place';label='この向きに配管を配置';disabled=false;
 }else if(started && trackingSlow){
  phase='scanning';label='空間認識をやり直す';disabled=false;
 }else if(started){
  phase='scanning';label='';
 }
 const forceButton=$('forcePlace');
 forceButton.hidden=desktopPreview||!started||modelReady||fatalError||
  (placementMode!=='manual'&&(placementMode!=='baseline'||tracking));
 forceButton.disabled=!camera||!anchor||fatalError||(placementMode==='manual'&&!hasFreshPlacementPose());
 if(forceButton.hidden&&document.activeElement===forceButton)ui.collapse.focus();
 ui.app.dataset.phase=phase;
 ui.stage.classList.toggle('can-place',phase==='place');
 $('regen').disabled=!anchor||fatalError;
 if(((!label||disabled)&&document.activeElement===ui.quick)||
    (phase!=='placed'&&document.activeElement===ui.reset))ui.collapse.focus();
 ui.quick.hidden=!label||phase==='unsupported';
 if(label && ui.quick.textContent!==label)ui.quick.textContent=label;
 ui.quick.disabled=disabled;
 ui.reset.hidden=phase!=='placed'||desktopPreview;
 ui.valveControls.hidden=!modelReady;
 ui.valveControls.disabled=!modelReady||fatalError;
 ui.collapse.textContent=modelReady?'バルブ・設定':'設定と使い方';
 ui.rescan.hidden=desktopPreview||(phase==='scanning'&&trackingSlow);
 if(fatalError)ui.rescan.disabled=true;
}
function waitForTracking(){
 clearTimeout(trackingTimeout);
 trackingTimeout=setTimeout(()=>{
  if(!started||tracking||modelReady||fatalError)return;
  trackingSlow=true;
  state('loading','空間認識に時間がかかっています');
  info('明るい場所で床・家具・壁の角をゆっくり映してください。カーテンや無地の壁だけでは認識しにくくなります。');
  ui.trackingDetails.textContent='認識をやり直せます。';
  ui.rescan.disabled=false;
  updateQuickAction();
 },8000);
}
const valveNames={ball:'ボール弁',gate:'仕切弁',butterfly:'バタフライ弁',control:'調節弁'};
function updateValveOptions(){
 ui.select.replaceChildren(...network.valves.map((v,index)=>{
  const option=document.createElement('option');
  option.value=String(index);
  const type=ValveMount.kindForValve(network,index);
  option.textContent='V-'+String(index+1).padStart(2,'0')+' '+valveNames[type];
  return option;
 }));
 ui.select.value=String(selected);
}
function setSelection(index){selected=clamp(index,0,Math.max(0,openings.length-1));ui.select.value=String(selected);syncControls();}
function syncControls(){const current=openings[selected]??1;ui.opening.value=String(Math.round(current*100));ui.openingOut.textContent=Math.round(current*100)+'%';ui.toggle.textContent=current>.5?'選択したバルブを閉める':'選択したバルブを開く';}
function refreshFlow(){
 if(!network)return;
 let summary;
 try{summary=Engine.solveFlow(network,openings);}catch(e){state('error','流量計算に失敗しました。');console.error(e);return;}
 flowDisplay?.sync(summary);
 const runningOutlets=flowDisplay?.outlets.filter(outlet=>outlet.group.visible).length??0;
 ui.summary.textContent=`通水系統：${summary.active} / ${network.terminals.length}（相対流量 ${summary.total.toFixed(2)}）`+(mode==='water'?' ／ 吐水表示：'+runningOutlets+' / '+network.terminals.length+'口':'')+(network.palette?' ／ 配色：'+network.palette:'');
 for(const v of valves)if(v.handle)ValveAssets.applyValveOpening(v,openings[v.index]);
}
function setOpening(index,value){
 if(!Number.isInteger(index)||index<0||index>=openings.length||!Number.isFinite(value))return;
 const next=clamp(Math.round(value*100)/100,0,1);
 if(next===openings[index])return;
 openings[index]=next;refreshFlow();if(index===selected)syncControls();
}
function addRod(parent,a,b,r,mat){const d=new THREE.Vector3().subVectors(b,a),len=d.length();if(len<.0001)return null;const obj=new THREE.Mesh(new THREE.CylinderGeometry(r,r,len,12),mat);obj.position.copy(a).add(b).multiplyScalar(.5);obj.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());parent.add(obj);return obj;}
function point(n,z=.06){return new THREE.Vector3(n.x*.00265,-n.y*.00265,z);}
function buildNetwork(){
 const revision=++valveRevision;
 delete ui.preview.dataset.alert;
 const seed=(Math.random()*4294967295)>>>0;
 network=Engine.makeNetwork({mode,surface:'wall',seed});openings=network.valves.map(()=>1);Gestures.reset(gesture);selected=0;updateValveOptions();
 if(!anchor){syncControls();return;}
 releaseAnchorResources(true);
 valves=[];
 if(debug?.probe){debug.addProbe(THREE,anchor);syncControls();return;}
 const ownedMaterials=[],labelTextures=[];
 const material=(color,metalness=.4,opacity=1)=>{const m=new THREE.MeshStandardMaterial({color,metalness,roughness:.51,transparent:opacity<1,opacity,depthWrite:opacity===1});ownedMaterials.push(m);return m;};
 const tint={water:[0x7b9ca6,0x6d8493],air:[0x829f98,0x69828d],plant:[0x998b7b,0x7b828a]}[mode];
 const pipeM=material(tint[0],.55,mode==='water'?.42:1),returnM=material(tint[1],.48),loadM=material(0xb48f65,.43);
 const jointM=material(0xb0bcb9,.48,mode==='water'?.42:1),valveM=material(0x869c9f,.53),leverM=material(0xd3a157,.44),wheelM=material(0x485961,.43);
 function at(parent,geom,mat,pos){const o=new THREE.Mesh(geom,mat);if(pos)o.position.copy(pos);parent.add(o);return o;}
 function collar(parent,p,r,axis,ratio=1.2){const c=at(parent,new THREE.CylinderGeometry(r*ratio,r*ratio,.026,14),jointM,p);c.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis);return c;}
 function addValveLabel(parent,index){
  const canvas=document.createElement('canvas');canvas.width=160;canvas.height=52;
  const c=canvas.getContext('2d');c.fillStyle='#173d43';c.fillRect(0,0,160,52);
  c.fillStyle='#fff';c.font='bold 29px monospace';c.textAlign='center';c.fillText('V-0'+(index+1),80,36);
  const tex=new THREE.CanvasTexture(canvas),m=new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:true,depthWrite:false});
  ownedMaterials.push(m);labelTextures.push(tex);
  const sprite=new THREE.Sprite(m);sprite.renderOrder=8;sprite.position.set(0,.23,.21);sprite.scale.set(.19,.065,1);parent.add(sprite);
 }
 // Translucent reference plane establishes a physical depth cue when viewed obliquely.
 const wallPanel=at(anchor,new THREE.PlaneGeometry(1.88,1.24),material(0x92a9a2,0,.075));
 wallPanel.position.z=-.11;
 const layout=window.WallPipePipeLayout.plan(network);
 const pipeFallback=new THREE.Group();pipeFallback.name='legacy-pipe-loading-fallback';anchor.add(pipeFallback);
 const jointRadius=new Map(),degrees=new Map();
 for(const e of network.edges){
  const r=clamp(e.diameter*.00172,.014,.052);
  for(const id of [e.a,e.b]){jointRadius.set(id,Math.max(jointRadius.get(id)||0,r));degrees.set(id,(degrees.get(id)||0)+1);}
  const a=point(network.nodes[e.a]),b=point(network.nodes[e.b]);
  const m=e.kind==='return'?returnM:e.kind==='load'?loadM:pipeM;
  if(e.valveIndex<0)addRod(pipeFallback,a,b,r,m);
  // A pipe sleeve shows the transition between a header and a smaller branch.
  if(e.kind==='supply'&&r>.032)collar(pipeFallback,a.clone().lerp(b,.83),r,b.clone().sub(a).normalize(),1.14);
 }
 const junctionShape=new THREE.SphereGeometry(1,12,9);
 for(const [id,r] of jointRadius){
  const p=point(network.nodes[id]),j=at(pipeFallback,junctionShape,jointM,p);
  j.scale.setScalar(r*1.06);
  if((degrees.get(id)||0)>=3)at(pipeFallback,new THREE.BoxGeometry(r*2.05,r*2.05,.025),jointM,p.clone().add(new THREE.Vector3(0,0,-.021)));
 }
 // A few support standoffs connect the long runs to the wall.
 let supports=0;
 for(const [id,degree] of degrees){if(degree<2||supports>=4)continue;
  const p=point(network.nodes[id]);p.z=-.035;
  at(pipeFallback,new THREE.BoxGeometry(.032,.027,.14),wheelM,p);supports++;
 }
 function attachAuthoredValve(i){
  const fit=ValveMount.mounting(network,i);
  const type=fit.type,p=new THREE.Vector3(fit.x,fit.y,fit.z);
  const mount=new THREE.Group();mount.name='valve-mount-'+i;
  mount.position.copy(p);mount.rotation.z=fit.rotationZ;
  // Local Y is the valve's pipeline axis. Fit actual flange-to-flange
  // length to the authored edge while preserving actuator depth/height.
  mount.scale.set(fit.radialScale,fit.axialScale,fit.radialScale);
  anchor.add(mount);
  const label=new THREE.Group();label.position.set(p.x,p.y,p.z);anchor.add(label);
  addValveLabel(label,i);
  const handleHeight={ball:.177,gate:.255,butterfly:.181,control:.250}[type];
  const entry={index:i,type,marker:new THREE.Vector3(p.x,p.y,p.z+handleHeight*fit.radialScale),mount,handle:null,disc:null};
  valves.push(entry);
  ValveAssets.loadValveModel(type).then(model=>{
   // Never attach a model from a previous regeneration of this AR scene.
   if(revision!==valveRevision||!anchor||!mount.parent){releaseValveInstance(model.root);return;}
   mount.add(model.root);
   (anchor.userData.valveAssetRoots ||= []).push(model.root);
   entry.handle=model.handle;entry.disc=model.disc;
   ValveAssets.applyValveOpening(entry,openings[i]);
  }).catch(error=>{
   if(revision!==valveRevision)return;
   console.error('Valve mesh failed',type,error);
   ui.preview.dataset.alert='error';ui.preview.textContent='バルブの3Dモデルを読み込めませんでした。通信を確認して再生成してください。';
  });
 }
 for(let i=0;i<network.valves.length;i++)attachAuthoredValve(i);
 // Graph-driven hollow GLB fittings replace old straight cylinders and spherical
 // junctions after loading. The transparent fallback is removed only on success.
 PipeAssets.createPipeAssembly(network,{mode,layout}).then(({root,materials,stats})=>{
  if(revision!==valveRevision||!anchor){for(const m of materials)m.dispose();return;}
  anchor.add(root);anchor.userData.pipeAssetRoot=root;
  anchor.userData.pipeAssetMaterials=materials;
  const discarded=new Set();
  pipeFallback.traverse(o=>{if(o.geometry&&!discarded.has(o.geometry)){discarded.add(o.geometry);o.geometry.dispose();}});
  anchor.remove(pipeFallback);
  console.info('Hollow pipe kit loaded',stats);
 }).catch(error=>{
  if(revision!==valveRevision)return;
  console.error('Pipe kit load failed; retaining fallback',error);
  ui.preview.dataset.alert='error';
  ui.preview.textContent='配管モデルを読み込めませんでした。通信を確認して再生成してください。';
 });
 anchor.userData.materials=ownedMaterials;
 anchor.userData.textures=labelTextures;
 try{
  // All outlets are separate objects. Never reuse one jet for the last valve.
  const baseline=Engine.solveFlow(network,network.valves.map(()=>1)).terminalFlows;
  flowDisplay=FlowVisuals.create({THREE,network,parent:anchor,point,mode,baseColor:colorByMode[mode],baseline,layout});
 }catch(error){
  console.error('Flow visualization unavailable',error);
  info('流量計算は利用できますが、水流の描画を準備できませんでした。');
 }
 refreshFlow();syncControls();
}
function resetPlacement(){placementFrame.clear();debug?.mark('reset-placement');stopHandSampling();clearHandOcclusion();ui.stage.classList.remove('ar-placed');if(anchor){anchor.visible=false;}modelReady=false;forcedPlacement=false;ui.reticle.classList.remove('is-placed');ui.distance.disabled=false;ui.height.disabled=false;ui.scale.disabled=false;ui.presetExplore.disabled=false;ui.presetOverview.disabled=false;ui.reset.disabled=true;Gestures.reset(gesture);showHandPoint(null,'');updateQuickAction();state(tracking?'ready':'loading',tracking?'配管を配置できます':'空間を認識中');info('＋を壁に向けて再配置してください。');if(started&&!tracking&&!fatalError)waitForTracking();}
function placeModel(force=false){
 if((placementMode==='baseline'&&!tracking&&!force)||!camera||!anchor||fatalError||!started){info('追跡が安定してから配置してください。');return;}
 if(placementMode!=='baseline'&&(!hasFreshPlacementPose()||!renderedPoseIsValid())){
  info('有効なカメラ姿勢を待っています。端末をゆっくり動かしてください。');updateQuickAction();return;
 }
 // Tracking comes from XR8; the approximate wall target is 1.5m along the view ray.
 // This is intentionally not presented as actual vertical-plane detection.
 camera.updateMatrixWorld(true);
 const forward=Spatial.centerRay(THREE,camera,inverseProjection);
 const flat=new THREE.Vector3(forward.x,0,forward.z);
 if((placementMode!=='baseline'&&![forward.x,forward.y,forward.z].every(Number.isFinite))||flat.length()<.2){info('壁の方向にスマホを向けてください。');return;}
 flat.normalize();
 anchor.position.copy(camera.position).addScaledVector(forward,Number(ui.distance.value));
 anchor.position.y+=Number(ui.height.value);
 anchor.scale.setScalar(Number(ui.scale.value));
 anchor.rotation.set(0,Math.atan2(-flat.x,-flat.z),0);
 anchor.visible=placementMode!=='early'||tracking||poseVisibility;anchor.updateMatrixWorld(true);
 ui.reticle.classList.add('is-placed');ui.distance.disabled=true;ui.height.disabled=true;ui.scale.disabled=false;ui.presetExplore.disabled=true;ui.presetOverview.disabled=true;
 poseOrigin=camera.position.clone();poseRotation=camera.quaternion.clone();
 lastPoseDisplay=0;
 placementFrame.capture(anchor);
 debug?.mark('placement',{forced:force,trackingGate:tracking,displayed:anchor.visible,distance:Number(ui.distance.value),height:Number(ui.height.value),scale:anchor.scale.x,
  position:anchor.position.toArray(),rotation:anchor.quaternion.toArray(),worldMatrix:anchor.matrixWorld.toArray(),
  cameraPosition:camera.position.toArray(),cameraWorldMatrix:camera.matrixWorld.toArray(),
  projection:camera.projectionMatrix.toArray(),cameraDistance:camera.position.distanceTo(anchor.position)});
 forcedPlacement=force;clearTimeout(trackingTimeout);
 modelReady=true;ui.stage.classList.add('ar-placed');ui.reset.disabled=false;
 Gestures.reset(gesture);updateQuickAction();
 ui.hand.textContent=debug?.handsOff?'診断中は手認識を停止しています。':landmarker?'手認識が有効です。バルブの前でピンチしてください。':'手認識を準備しています…';
 handStatus(landmarker?'ready':'idle',debug?.handsOff?'手認識：診断用に停止':landmarker?'手認識：準備完了。バルブへ手を向けてください。':'手認識：モデルを読み込み中');
 if(video&&!landmarker&&!loadingHand)initializeHandTracking();
 if(video&&!handTimer)scheduleHandSampling();
 if(placementMode==='early'&&!tracking&&!poseVisibility){
  state('loading','早期配置を記録しました');
  info('通常の追跡条件を満たすと表示します。');return;
 }
 state('ready',forcedPlacement&&!tracking?'手動配置（空間追跡の安定待ち）':'配管を配置しました');
 info(forcedPlacement&&!tracking?'現在のカメラ位置を基準に配置しました。追跡が安定するまで位置がずれる場合があります。':'バルブをつまんで回すか、タップで開閉できます。');
}
function projectMarkers(rect=ui.canvas.getBoundingClientRect()){
 if(!modelReady||!anchor||!camera)return [];
 camera.updateMatrixWorld(true);
 return valves.map(v=>{
  const p=anchor.localToWorld(v.marker.clone()).project(camera);
  return {x:rect.left+(p.x+1)*rect.width*.5,y:rect.top+(1-p.y)*rect.height*.5,
   valid:p.z>-1&&p.z<1&&Math.abs(p.x)<=1&&Math.abs(p.y)<=1};
 });
}
function pickValve(x,y){const points=projectMarkers();let idx=-1,best=85;for(let i=0;i<points.length;i++){if(!points[i].valid)continue;const d=Math.hypot(x-points[i].x,y-points[i].y);if(d<best){idx=i;best=d;}}return idx;}
function showHandPoint(p,kind){if(!p){ui.pointer.style.display='none';return;}ui.pointer.style.display='block';ui.pointer.style.left=p.x+'px';ui.pointer.style.top=p.y+'px';ui.pointer.classList.toggle('grab',kind==='grab'||kind==='rotate');}
function handleGesture(result){
 if(result.point)showHandPoint(result.point,result.kind);else showHandPoint(null,'');
 if((!tracking&&!forcedPlacement)||!modelReady||fatalError)return;
 if(result.kind==='grab'){setSelection(result.index);ui.hand.textContent=`V-0${result.index+1} をつかみました。手を回してください。`;handStatus('tracking',`手認識：V-0${result.index+1} をつかんでいます`);}
 if(result.kind==='rotate'){setOpening(result.index,result.value);ui.hand.textContent=`V-0${result.index+1} の開度 ${Math.round(openings[result.index]*100)}%`;handStatus('tracking',`V-0${result.index+1}：開度 ${Math.round(openings[result.index]*100)}%`);}
 if(result.kind==='dwell-toggle'){setSelection(result.index);setOpening(result.index,result.value);ui.hand.textContent='手のかざし操作で開閉しました。';handStatus('tracking',`V-0${result.index+1}：手をかざして切替完了`);}
 if(result.kind==='release'){
  ui.hand.textContent='手を離しました。';
  handStatus('ready','手認識：手を離しました');
 }
 if(result.kind==='hover'){ui.hand.textContent=`V-0${result.index+1} に手をかざし中：${Math.round(result.progress*100)}%`;handStatus('tracking',`V-0${result.index+1} にかざし中 ${Math.round(result.progress*100)}%`);}
}
async function initializeHandTracking(){
 if(debug?.handsOff||loadingHand||landmarker||!video)return;
 const generation=handGeneration;
 loadingHand=true;handInitFailed=false;ui.handRetry.style.display='none';
 ui.handFailureDetails.hidden=true;ui.handFailureDetails.textContent='';
 ui.hand.textContent='手認識ライブラリを準備中…';handStatus('idle','手認識：初期化を開始しました');
 try{
  const result=await HandLoader.load({
   preferGPU:false,
   timeoutMs:20000,
   onStage:(stage,message)=>{
    if(generation!==handGeneration||fatalError)return;
    ui.hand.textContent=message;
    handStatus(stage==='READY'?'ready':'idle','手認識 '+stage+'：'+message);
   }
  });
  if(generation!==handGeneration||!video||fatalError){result.landmarker.close?.();return;}
  landmarker=result.landmarker;
  scheduleHandSampling();
  ui.hand.textContent='手認識が有効です。バルブの前でピンチしてください。';
  handStatus('ready','手認識：準備完了（'+result.delegate+' / '+result.provider+'）。手を映してください。');
 }catch(err){
  if(generation!==handGeneration||fatalError)return;
  console.error('Hand tracker unavailable',err);
  handInitFailed=true;ui.handRetry.style.display='block';
  const kind=err?.stage==='SDK'?'ライブラリ取得':err?.stage==='WASM'?'推論エンジン読込':'認識モデルの初期化';
  const cause=String(err?.details?.at(-1)||err?.message||'Unknown error').slice(0,210);
  ui.handFailureDetails.hidden=false;
  ui.handFailureDetails.textContent='失敗した処理：'+kind+'。詳細：'+cause+'。ネットワーク接続を確認し、再試行してください。';
  ui.hand.textContent='手認識を起動できません。下の診断情報を確認し、再試行してください。';
  handStatus('error','手認識：'+kind+'に失敗。操作パネルの詳細を確認');
 }finally{
  loadingHand=false;
  if(generation!==handGeneration&&video&&modelReady&&!landmarker&&!fatalError)initializeHandTracking();
 }
}

function sampleHand(){
 const now=performance.now();
 lastInference=now;
 if((!tracking&&!forcedPlacement)||!modelReady||fatalError||document.hidden){showHandPoint(null,'');clearHandOcclusion();return;}
 if(!video){clearHandOcclusion();handStatus('error','手認識：カメラ映像を取得できません');return;}
 if(!landmarker){clearHandOcclusion();return;}
 if(video.readyState<2||!video.videoWidth||!video.videoHeight){invalidateHandCoordinates();handStatus('idle','手認識：カメラ映像を準備中');return;}
 // XR camera streams may expose a video whose currentTime stays unchanged
 // while the WebGL frame pipeline advances. Use a time budget, not currentTime,
 // to avoid permanently freezing hand recognition on affected iPhones.
 try{
  const measure=performance.now();
  const detections=landmarker.detectForVideo(video,now),landmarks=detections?.landmarks?.[0];
  const cost=performance.now()-measure;
  debug?.inference(cost,video.currentTime,Boolean(landmarks));
  slowFrames=cost>110?Math.min(3,slowFrames+1):Math.max(0,slowFrames-1);
  const delay=slowFrames>=3?550:clamp(Math.ceil(cost*5),125,550);
  if(handSampleDelay!==delay){
   handSampleDelay=delay;
   if(slowFrames===3&&delay===550)ui.hand.textContent='手認識の処理負荷が高いため、認識頻度を下げています。';
  }
  if(!landmarks){Gestures.step(gesture,null,[],openings,now);showHandPoint(null,'');clearHandOcclusion();handStatus('ready','手認識：手が見つかりません。明るい場所で手を映してください。');return;}
  // The source video comes from XR8.onAttach. Coordinates are image-space only.
  const rect=ui.canvas.getBoundingClientRect();
  const points=HandMap.mapLandmarks(landmarks,{videoWidth:video.videoWidth,videoHeight:video.videoHeight,rect,mode:ui.alignment.value});
  if(!points){invalidateHandCoordinates();return;}
  paintHandOcclusion(points,rect);
  const visible=projectMarkers(rect).map(v=>v.valid?v:{x:-99999,y:-99999});
  const event=Gestures.step(gesture,points,visible,openings,now,{gripRadius:Math.min(92,rect.width*.20)});
  handleGesture(event);
  if(event.kind==='tracking'||event.kind==='pinch-outside')handStatus('ready',event.kind==='tracking'?'手認識：手を検出。バルブに近づけてください。':'手認識：指を検出。バルブの近くでピンチしてください。');
 }catch(err){console.error('Hand frame processing stopped',err);try{landmarker?.close?.();}catch{}landmarker=null;handInitFailed=true;ui.handRetry.style.display='block';Gestures.reset(gesture);ui.hand.textContent='手認識が停止しました。タップ操作を使用してください。';handStatus('error','手認識：処理エラー。操作パネルから再試行');clearHandOcclusion();showHandPoint(null,'');}
}
function animateFlow(){if(modelReady&&network)flowDisplay?.animate(performance.now());}
function pipePipelineModule(){return {
 name:'wallpipe-world-hand',
 onStart:()=>{
  releaseAnchorResources();
  modelReady=false;forcedPlacement=false;tracking=false;trackingSlow=false;
  lastValidPoseAt=-Infinity;validPlacementPose=false;
  poseOrigin=null;poseRotation=null;lastPoseDisplay=0;placementFrame.clear();
  debug?.mark('session-start',{engine:window.XR8.version?.(),scale:debug?.scale??'absolute'});
  trackingGate.good=0;trackingGate.bad=0;trackingGate.stable=false;
  const xrscene=window.XR8.Threejs.xrScene();scene=xrscene.scene;camera=xrscene.camera;
  // Initial responsive origin and orientation. Absolute mode estimates its own height.
  camera.position.set(0,1.6,0);
  camera.updateMatrixWorld(true);
  disposeHandOcclusion();
  try{
   handDepthMask=HandDepthMask.create({THREE,camera,canvas:ui.occlusion});
   occlusionFault=false;
  }catch(err){
   console.warn('Depth mask unavailable; gesture control remains enabled',err);
   ui.occlusionToggle.checked=false;occlusionFault=true;
  }
  for(const light of xrLights)light.removeFromParent();
  const hemisphere=new THREE.HemisphereLight(0xf3fffc,0x49605f,2.2);
  const light=new THREE.DirectionalLight(0xffffff,1.5);light.position.set(-1,2,3);
  xrLights=[hemisphere,light];scene.add(...xrLights);
  anchor=new THREE.Group();anchor.name='wallpipe-fixed-world-anchor';anchor.visible=false;scene.add(anchor);
  window.XR8.XrController.updateCameraProjectionMatrix(initialOrigin());
  buildNetwork();state('loading','空間を認識中');info('模様のある床や家具をゆっくり映してください。');updateQuickAction();
 },
 onAttach:({video:sourceVideo,stream:sourceStream})=>{
  video=sourceVideo||null;
  if(!video&&sourceStream){
    ownedVideo=document.createElement('video');ownedVideo.muted=true;ownedVideo.playsInline=true;ownedVideo.autoplay=true;
    ownedVideo.srcObject=sourceStream;video=ownedVideo;ownedVideo.play().catch(()=>{handStatus('error','手認識：映像の再生に失敗しました');});
  }
  handStatus('idle',video?'手認識：配管を配置すると起動します':'手認識：カメラ映像の取得を確認中');
  if(modelReady&&landmarker)scheduleHandSampling();
  if(modelReady&&!landmarker)initializeHandTracking();
 },
 onDetach:()=>{stopHandSampling();disposeHandOcclusion();handGeneration++;valveRevision++;
  const hadError=fatalError;
  clearTimeout(trackingTimeout);
  started=false;
  try{landmarker?.close?.();}catch{}
  landmarker=null;
  if(ownedVideo){ownedVideo.pause();ownedVideo.srcObject=null;ownedVideo=null;}
  debug?.mark('session-end');
  video=null;tracking=false;TrackingGate.reset(trackingGate);
  releaseAnchorResources();
  for(const light of xrLights)light.removeFromParent();
  xrLights=[];scene=null;camera=null;valves=[];network=null;
  if(!hadError)resetPlacement();
  modelReady=false;forcedPlacement=false;
  ui.stage.classList.remove('running','ar-placed');
  $('positionHud').hidden=true;
  if(!hadError)failAR('カメラ接続が終了しました。ページを再読み込みしてください。');
  else updateQuickAction();
  ui.hand.textContent='ARが停止しました。再起動して配管を配置し直してください。';
 },
 onDeviceOrientationChange:invalidateHandCoordinates,
 onCanvasSizeChange:invalidateHandCoordinates,
 onVideoSizeChange:invalidateHandCoordinates,
 onUpdate:({processCpuResult,frameStartResult})=>{
  if(fatalError)return;
  const reality=processCpuResult?.reality;
  // Threejs.pipelineModule applies the SDK's translation, rotation and intrinsics
  // before this callback. Keep the SDK's view and video in the same frame.
  const now=performance.now();
  if(camera)updatePoseReadout(reality,now);
  const status=reality?.trackingStatus||'INITIALIZING';
  const reason=reality?.trackingReason||'UNSPECIFIED';
  const poseValid=Spatial.validFrame(reality);
  const stable=TrackingGate.update(trackingGate,poseValid?status:'INITIALIZING');
  const wasFresh=validPlacementPose&&now-lastValidPoseAt<=350;
  validPlacementPose=placementMode!=='baseline'&&poseValid&&Boolean(renderedPoseIsValid());
  if(validPlacementPose)lastValidPoseAt=now;
  const canPlace=validPlacementPose;
  if(canPlace!==wasFresh&&!modelReady)updateQuickAction();
  if(stable!==tracking||status!==lastTracking||reason!==lastReason){
   const lostTracking=tracking&&!stable;
   tracking=stable;lastTracking=status;lastReason=reason;
   if(tracking){trackingSlow=false;clearTimeout(trackingTimeout);}
   else if(lostTracking&&!modelReady)waitForTracking();
   ui.trackingDetails.textContent=tracking?'追跡：安定（NORMAL）':status==='NORMAL'?(poseValid?'追跡：安定化中':'追跡：カメラ姿勢を取得中'):status==='LIMITED'?`追跡：制限あり（${reason}）`:'追跡：初期化中';
   ui.rescan.disabled=false;
   if(tracking){
    state('ready',modelReady?'配管を配置しました':'配管を配置できます');
    info(modelReady?'バルブをつまんで回すか、タップで開閉できます。':'中央の＋を壁に向けて配置してください。');
   }else if(forcedPlacement&&modelReady){
    state('loading','手動配置（空間追跡の安定待ち）');
    info('追跡が安定するまで位置がずれる場合があります。必要に応じて配置を解除してください。');
   }else if(!trackingSlow){
    state('loading',modelReady?'空間追跡の復帰待ち':'空間を認識中');
    info('模様のある床や家具をゆっくり映してください。');
   }
   updateQuickAction();
  }
  if(modelReady&&anchor){
   if(tracking)forcedPlacement=false;
   anchor.visible=poseVisibility?validPlacementPose:(tracking||forcedPlacement);
  }
  if(debug&&camera){
   camera.updateMatrixWorld(true);
   debug.frame({now,frameStartResult,reality,camera,anchor,placementFrame,stable,poseValid,video,maskVisible:Boolean(handDepthMask?.mesh.visible)});
  }
  if(tracking||forcedPlacement||poseVisibility&&validPlacementPose)animateFlow();
  if(!tracking&&!forcedPlacement){
   stopHandSampling();invalidateHandCoordinates();
   if(modelReady)handStatus('idle','手認識：空間追跡の復帰待ち');
  }else if(!handTimer)scheduleHandSampling();
  if(lastMaskUpdate&&performance.now()-lastMaskUpdate>Math.max(260,handSampleDelay*1.6)){
   invalidateHandCoordinates();
  }
 },
 onRender:()=>debug?.render(camera,placementFrame,anchor),
 onCameraStatusChange:({status})=>{
  if(status==='failed')failAR('ブラウザのカメラ権限を確認して再試行してください。3Dプレビューも利用できます。');
  else if(status==='hasVideo'&&!fatalError){ui.trackingDetails.textContent='カメラ映像取得済み。SLAMの初期化を確認中。';updateQuickAction();}
 },
 onException:(e)=>{failAR('AR処理でエラーが発生しました。再起動してください。',e);}
};}
function startAR(){
 if(started||!window.XR8||!deviceSupported)return;
 started=true;
 ui.stage.classList.add('running');
 state('loading','カメラを起動中');
 info('許可を求められたら、カメラの利用を許可してください。');
 updateQuickAction();
 try{
  window.XR8.XrController.configure({disableWorldTracking:false,scale:debug?.scale??'absolute'});
  const modules=[window.XR8.GlTextureRenderer.pipelineModule(),window.XR8.Threejs.pipelineModule(),window.XR8.XrController.pipelineModule()];
  if(window.XRExtras?.FullWindowCanvas?.pipelineModule)modules.push(window.XRExtras.FullWindowCanvas.pipelineModule());
  else ui.trackingDetails.textContent='全画面補正ライブラリを取得できません。再読み込みを試してください。';
  modules.push(pipePipelineModule());
  window.XR8.addCameraPipelineModules(modules);
  const session=window.XR8.run({canvas:ui.canvas,allowedDevices:window.XR8.XrConfig.device().MOBILE,cameraConfig:{direction:window.XR8.XrConfig.camera().BACK}});
  if(session&&typeof session.catch==='function')session.catch(e=>failAR('カメラの利用環境を確認して再試行してください。',e));
  if(!fatalError)waitForTracking();
 }catch(err){
  ui.stage.classList.remove('running');
  failAR('カメラの利用環境を確認して再試行してください。3Dプレビューも利用できます。',err);
 }
}
function checkEngine(){
 if(engineChecked)return true;
 if(!window.XR8?.XrDevice)return false;
 engineChecked=true;
 fatalError=false;
 deviceSupported=Boolean(navigator.mediaDevices?.getUserMedia)&&
  window.XR8.XrDevice.isDeviceBrowserCompatible({allowedDevices:window.XR8.XrConfig.device().MOBILE});
 if(deviceSupported){
  state('ready','カメラはオフです');
  info('カメラを許可して、仮想の配管を空間に配置します。');
 }else{
  state('unsupported','この環境では空間固定ARを利用できません');
  info('スマートフォン・タブレットで開くか、この端末で3Dプレビューをご覧ください。');
 }
 updateQuickAction();
 return true;
}
if(!desktopPreview)window.addEventListener('xrloaded',checkEngine);
if(!desktopPreview&&!checkEngine())setTimeout(()=>{
 if(!checkEngine())failAR('通信を確認して再試行するか、3Dプレビューをご覧ください。');
},14000);
ui.distance.addEventListener('input',()=>{ui.distanceOut.textContent=Number(ui.distance.value).toFixed(1)+'m';});
ui.height.addEventListener('input',()=>{ui.heightOut.textContent=Math.round(Number(ui.height.value)*100)+'cm';});
ui.scale.addEventListener('input',()=>{ui.scaleOut.textContent=Math.round(Number(ui.scale.value)*100)+'%';if(modelReady&&anchor)anchor.scale.setScalar(Number(ui.scale.value));});
function selectViewPreset(kind){
 if(modelReady){info('観察方法を変更する場合は、一度「配置を解除」してください。');return;}
 const nearby=kind==='explore';
 ui.distance.value=nearby?'1.3':'2.2';
 ui.scale.value=nearby?'1.85':'0.95';
 ui.distanceOut.textContent=Number(ui.distance.value).toFixed(1)+'m';
 ui.scaleOut.textContent=Math.round(Number(ui.scale.value)*100)+'%';
 ui.presetExplore.setAttribute('aria-pressed',String(nearby));
 ui.presetOverview.setAttribute('aria-pressed',String(!nearby));
 info(nearby?'近くで探索：配管が視野からはみ出す配置です。スマホを移動して観察します。':'全体を確認：配管全体を遠めから観察する配置です。');
}
ui.presetExplore.addEventListener('click',()=>selectViewPreset('explore'));
ui.presetOverview.addEventListener('click',()=>selectViewPreset('overview'));

function rescan(){
  if(!started||!window.XR8||fatalError)return;
  trackingSlow=false;
  TrackingGate.reset(trackingGate);tracking=false;lastValidPoseAt=-Infinity;validPlacementPose=false;resetPlacement();waitForTracking();
  if(typeof window.XR8.XrController.recenter==='function')window.XR8.XrController.recenter();
  else window.XR8.XrController.updateCameraProjectionMatrix(initialOrigin());
  poseOrigin=null;poseRotation=null;lastPoseDisplay=0;
  debug?.mark('recenter');
  ui.trackingDetails.textContent='追跡を再初期化中。模様のある場所をゆっくり映してください。';
  state('loading','空間を認識中');
  info('模様のある床や家具をゆっくり映してください。');
}
ui.rescan.addEventListener('click',rescan);
ui.occlusionToggle.addEventListener('change',()=>{if(!ui.occlusionToggle.checked)clearHandOcclusion();});
function invalidateHandCoordinates(){
 Gestures.step(gesture,null,[],openings,performance.now());
 clearHandOcclusion();showHandPoint(null,'');
}
window.addEventListener('resize',invalidateHandCoordinates);
ui.alignment.addEventListener('change',invalidateHandCoordinates);
if(!desktopPreview){
 window.addEventListener('pagehide',()=>{if(started)stopXRSession();});
 window.addEventListener('pageshow',event=>{if(event.persisted&&fatalError)window.location.reload();});
}
ui.handRetry.addEventListener('click',()=>{if(video&&!loadingHand){initializeHandTracking();}else ui.hand.textContent='先にARを開始し、配管を配置してください。';});
document.addEventListener('visibilitychange',()=>{
 invalidateHandCoordinates();lastInference=0;
 if(document.hidden){
  stopHandSampling();
  if(started)ui.hand.textContent='アプリは一時停止中です。';
 }else if(started){
  scheduleHandSampling();
  ui.hand.textContent=handInitFailed?'手認識を再試行するか、タッチで操作してください。':
   landmarker?'手認識が有効です。':'配管を配置すると手認識を準備します。';
 }
});
ui.quick.addEventListener('click',()=>{if(fatalError){window.location.reload();return;}if(!started)startAR();else if(!modelReady){if((placementMode==='early'&&ui.app.dataset.phase==='place')||(placementMode==='baseline'&&tracking))placeModel();else if(trackingSlow)rescan();}});
ui.reset.addEventListener('click',resetPlacement);
$('forcePlace').addEventListener('click',()=>placeModel(true));
ui.select.addEventListener('change',()=>setSelection(Number(ui.select.value)));
ui.opening.addEventListener('input',()=>setOpening(selected,Number(ui.opening.value)/100));
ui.toggle.addEventListener('click',()=>setOpening(selected,openings[selected]>.5?0:1));
$('regen').addEventListener('click',()=>{if(!anchor||fatalError)return;buildNetwork();info(desktopPreview?'配管を再生成しました。バルブをクリック・タップで開閉できます。':modelReady?'配管を再生成しました。空間位置は維持しています。':'配管を再生成しました。カメラを起動し配置してください。');});
for(const b of document.querySelectorAll('[data-mode]'))b.addEventListener('click',()=>{mode=b.dataset.mode;for(const c of document.querySelectorAll('[data-mode]'))c.setAttribute('aria-pressed',String(c===b));buildNetwork();});
let tapStart=null;
ui.canvas.addEventListener('pointerdown',e=>{tapStart={id:e.pointerId,x:e.clientX,y:e.clientY};});
ui.canvas.addEventListener('pointermove',e=>{
 if(tapStart&&Math.hypot(e.clientX-tapStart.x,e.clientY-tapStart.y)>8)tapStart=null;
});
ui.canvas.addEventListener('pointercancel',()=>{tapStart=null;});
ui.canvas.addEventListener('pointerup',e=>{
 const tap=tapStart;tapStart=null;
 if(!tap||tap.id!==e.pointerId||!modelReady||(!tracking&&!forcedPlacement)||fatalError)return;const idx=pickValve(e.clientX,e.clientY);if(idx>=0){setSelection(idx);setOpening(idx,openings[idx]>.5?0:1);ui.hand.textContent=`画面タップで V-0${idx+1} を操作しました。`;}});
syncControls();updateQuickAction();

async function startDesktopPreview(){
 const {OrbitControls}=await import('three/addons/controls/OrbitControls.js');
 const renderer=new THREE.WebGLRenderer({canvas:ui.canvas,antialias:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));
 renderer.setClearColor(0xe1e7e3);
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 scene=new THREE.Scene();
 camera=new THREE.PerspectiveCamera(45,1,.01,100);
 camera.position.set(.2,.1,3.4*Math.max(1,.9/(ui.canvas.clientWidth/ui.canvas.clientHeight)));
 scene.add(new THREE.HemisphereLight(0xffffff,0x647b72,2));
 const light=new THREE.DirectionalLight(0xffffff,2);
 light.position.set(-1,2,3);scene.add(light);
 anchor=new THREE.Group();scene.add(anchor);
 const controls=new OrbitControls(camera,ui.canvas);
 controls.target.set(0,0,.06);controls.enableDamping=true;
 controls.minDistance=.7;controls.maxDistance=12;
 function resize(){
  const rect=ui.canvas.getBoundingClientRect();
  if(!rect.width||!rect.height)return;
  renderer.setSize(rect.width,rect.height,false);
  camera.aspect=rect.width/rect.height;camera.updateProjectionMatrix();
 }
 const canvasObserver=new ResizeObserver(resize);
 canvasObserver.observe(ui.canvas);resize();
 started=true;tracking=true;modelReady=true;
 ui.scale.value='1';ui.scaleOut.textContent='100%';
 ui.app.dataset.preview='true';
 ui.stage.classList.add('ar-placed');
 buildNetwork();updateQuickAction();
 state('ready','3Dプレビュー');
 info('バルブをクリック・タップで開閉。ドラッグで回転、ホイール・ピンチで拡大できます。');
 ui.distance.disabled=true;ui.height.disabled=true;
 ui.presetExplore.disabled=true;ui.presetOverview.disabled=true;
 ui.occlusionToggle.disabled=true;ui.alignment.disabled=true;
 ui.hand.textContent='3Dプレビューはクリック・タップで操作できます。';
 ui.trackingDetails.textContent='3Dプレビュー表示中';
 renderer.setAnimationLoop(()=>{
  controls.update();animateFlow();renderer.render(scene,camera);
 });
 window.addEventListener('pagehide',event=>{
  if(event.persisted)return;
  valveRevision++;canvasObserver.disconnect();
  renderer.setAnimationLoop(null);controls.dispose();releaseAnchorResources();renderer.dispose();
 });
}
if(desktopPreview)startDesktopPreview().catch(error=>{
 failAR('3D表示を開始できません。WebGLと通信状況を確認してください。',error);
});
