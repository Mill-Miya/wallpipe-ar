import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=process.env.WALLPIPE_TEST_URL||'http://127.0.0.1:8765/spatial-v0108/index.html';
const browser=await chromium.launch({headless:true});
const earlyByDistance=new Map();
try{
 for(const [mode,visibility,distance,stationaryScale] of [
  ...[.8,1.3,2].flatMap(distance=>[['early','pose',distance],['manual','gate',distance]]),
  ['manual','gate',1.3,'absolute'],['manual','gate',1.3,'responsive'],
  ['baseline','gate',null]
 ]){
  const probe=distance!==null;
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{value:'iPhone Safari'}));
  await page.route('**/xrextras.js',route=>route.fulfill({contentType:'application/javascript',body:
   'window.XRExtras={FullWindowCanvas:{pipelineModule:()=>({})}};'}));
  await page.route('**/xr.js',route=>route.fulfill({contentType:'application/javascript',body:`
   let scene,camera,world;
   const empty={pipelineModule:()=>({})};
   window.XR8={
    GlTextureRenderer:empty,Threejs:{...empty,xrScene:()=>({scene,camera})},
    XrController:{...empty,configure(config){window.fixtureConfig=config},updateCameraProjectionMatrix(){}},
    XrConfig:{device:()=>({MOBILE:'mobile'}),camera:()=>({BACK:'back'})},
    XrDevice:{isDeviceBrowserCompatible:()=>true},
    addCameraPipelineModules(modules){world=modules.at(-1)},
    run(){
     scene=new THREE.Scene();camera=new THREE.PerspectiveCamera(55,.5,.01,50);
     window.fixtureScene=scene;window.fixtureCamera=camera;world.onStart();
     window.fixtureMove=(status='NORMAL',x=0,invalid='')=>{
      const position={x,y:invalid==='jump'?1.85:1.6,z:0},rotation={x:0,y:0,z:0,w:1};
      camera.position.copy(position);camera.quaternion.copy(rotation);
      camera.updateMatrixWorld(true);
      const intrinsics=camera.projectionMatrix.toArray();
      if(invalid==='render')camera.quaternion.set(0,0,0,0);
      if(invalid==='sdk')intrinsics.fill(0);
      world.onUpdate({processCpuResult:{reality:{position,rotation,intrinsics,
       trackingStatus:status,trackingReason:status==='INITIALIZING'?'INITIALIZING':'UNSPECIFIED'}}});
      world.onRender();
     };
    }
   };
   window.dispatchEvent(new Event('xrloaded'));
  `}));
  await page.clock.install();
  const params=new URLSearchParams({spatialDebug:1,placement:mode,visibility,...(probe?{probe:'cube',hands:'off',distance}:{})});
  if(stationaryScale){params.set('stationary','1');params.set('scale',stationaryScale);}
  const response=await page.goto(base+'?'+params);
  assert(response?.ok());
  assert.match(await page.title(),/v0\.10\.8/);
  await page.getByRole('button',{name:'ARカメラを開始',exact:true}).click();
  const phase=()=>page.locator('#app').getAttribute('data-phase');
  const feed=(status,x=0,invalid='')=>page.evaluate(([s,x,i])=>window.fixtureMove(s,x,i),[status,x,invalid]);
  const props=()=>page.evaluate(()=>{
   const anchor=window.fixtureScene.getObjectByName('wallpipe-fixed-world-anchor');
   return {shown:anchor.visible,world:anchor.matrixWorld.toArray(),
    camera:window.fixtureCamera.matrixWorld.toArray(),records:window.WallPipeSpatialDebug.snapshot().records};
  });
  await feed('INITIALIZING',0,'sdk');
  assert.equal(await phase(),'scanning');
  if(mode==='manual')assert.equal(await page.locator('#forcePlace').isDisabled(),true);
  await feed('LIMITED',0,'render');
  assert.equal(await phase(),'scanning');
  await feed('LIMITED');
  assert.equal(await page.evaluate(()=>window.fixtureConfig.enableWorldPoints),undefined);
  if(mode==='baseline'){
   assert.equal(await phase(),'scanning');
   await page.evaluate(()=>{for(let i=0;i<9;i++)window.fixtureMove()});
   assert.equal(await phase(),'scanning');
   await feed('NORMAL');
  }
  const action=mode==='manual'?page.locator('#forcePlace'):page.locator('#quickAction');
  if(mode==='early'){
   await feed('LIMITED',0,'sdk');
   assert.equal(await phase(),'scanning');
   await feed('LIMITED');
   await page.clock.runFor(400);
   await action.click();
   assert.equal(await phase(),'scanning','Stale pose cannot be placed');
   await feed('LIMITED');
  }
  await action.click();
  assert.equal(await phase(),'placed');
  const initial=await props();
  assert.equal(initial.shown,mode!=='early'||visibility==='pose');
  assert.equal(await page.getByRole('button',{name:'静止試験を開始',exact:true}).count(),stationaryScale?1:0);
  const placement=initial.records.findLast(event=>event.event==='placement');
  assert.equal(placement.sdk.status,mode==='baseline'?'NORMAL':'LIMITED');
  assert.equal(placement.forced,mode==='manual');
  assert.equal(placement.distance,distance??1.3);
  if(stationaryScale){
   assert.equal(await page.evaluate(()=>window.fixtureConfig.scale),stationaryScale);
   assert.equal(await page.evaluate(()=>window.fixtureConfig.disableWorldTracking),false);
   await page.clock.runFor(160);
   await feed('LIMITED');
   await page.getByRole('button',{name:'静止試験を開始',exact:true}).click();
   await page.clock.runFor(160);
   await feed('LIMITED');
   await feed('NORMAL',0,'jump');
   const transition=(await props()).records.findLast(event=>event.event==='stationary-transition');
   assert.equal(transition.from,'LIMITED');assert.equal(transition.to,'NORMAL');
   assert.deepEqual(transition.sdkTranslation,[0,.25,0]);
   assert.deepEqual(transition.renderTranslation,[0,.25,0]);
   assert.equal(transition.anchorMatrixMaxDelta,0);
   assert.equal(transition.renderProjectionMaxDelta,0);
   assert.equal(transition.sdkRotationDegrees,0);
   assert(transition.screenCenterDelta[1]<-.15);
   assert.deepEqual((await props()).world,initial.world);
   await page.getByRole('button',{name:'静止試験を終了',exact:true}).click();
   assert.equal((await props()).records.findLast(event=>event.event==='stationary-window').sdkTranslation[1],.25);
   await page.clock.runFor(160);await feed('NORMAL',0,'jump');
   await page.getByRole('button',{name:'静止試験を開始',exact:true}).click();
   await feed('LIMITED',0,'sdk');await feed('NORMAL',0,'jump');
   assert.equal((await props()).records.filter(event=>event.event==='stationary-transition').length,1,
    'Invalid intervening frames cannot be reported as a continuous transition');
   await page.getByRole('button',{name:'静止試験を終了',exact:true}).click();
   await page.clock.runFor(160);await feed('NORMAL',.5,'jump');
   assert.equal((await props()).camera[12],.5);
   assert.deepEqual((await props()).world,initial.world);
   console.log('PASS stationary tracking transition and unchanged translation:',stationaryScale);
   await page.close();
   continue;
  }
  if(probe){
   await page.clock.runFor(150);
   await feed('LIMITED');
   await page.getByRole('button',{name:'50 cm試験の開始点',exact:true}).click();
  }
  await page.clock.runFor(200);
  await feed('LIMITED',.5);
  const moved=await props();
  const frame=moved.records.findLast(event=>event.event==='frame');
  assert.equal(moved.camera[12],.5);
  const expected=Math.atan2(.5,distance??1.3)*180/Math.PI;
  assert(Math.abs(frame.horizontalViewAngle-expected)<.1);
  if(probe){
   await page.getByRole('button',{name:'50 cm移動後を記録',exact:true}).click();
   const m=(await props()).records.findLast(event=>event.event==='measured-lateral-travel');
   assert.equal(m.sdkLateralRatio,1);
   assert(Math.abs(m.observedAngle-expected)<.1);
   assert(Math.abs(m.initialOpticalDepth-distance)<1e-9);
   assert.deepEqual(m.statuses,['LIMITED']);
   const result={anchor:initial.world,camera:moved.camera,angle:m.observedAngle};
   if(mode==='early')earlyByDistance.set(distance,result);
   else assert.deepEqual(result,earlyByDistance.get(distance));
  }
  assert.deepEqual(initial.world,moved.world);
  await feed('NORMAL',.8);
  const event=(await props()).records.findLast(event=>event.event==='tracking-transition');
  assert.equal(event.from,'LIMITED');assert.equal(event.to,'NORMAL');
  assert(Math.abs(event.sdkPositionDelta[0]-.3)<1e-6);
  await page.evaluate(()=>{for(let i=0;i<9;i++)window.fixtureMove('NORMAL',.8)});
  assert.equal((await props()).shown,true);
  assert.deepEqual((await props()).world,initial.world);
  for(let i=0;i<3;i++)await feed('LIMITED');
  assert.equal((await props()).shown,visibility==='pose');
  if(probe){
   await page.evaluate(()=>{for(let i=0;i<10;i++)window.fixtureMove()});
   await page.clock.runFor(180);await feed('NORMAL',0);
   await page.getByRole('button',{name:'50 cm試験の開始点',exact:true}).click();
   await page.clock.runFor(180);await feed('NORMAL',.3);
   await page.getByRole('button',{name:'50 cm移動後を記録',exact:true}).click();
   const m=(await props()).records.findLast(event=>event.event==='measured-lateral-travel');
   assert.equal(m.sdkLateralRatio,.6);
   assert(m.observedAngle<m.idealAngleAtSdkDepth);
   assert.deepEqual(m.statuses,['NORMAL']);
  }
  if(visibility==='pose'){
   await feed('LIMITED',0,'render');
   assert.equal((await props()).shown,false);
  }
  if(!probe){
   await page.waitForFunction(()=>window.fixtureScene.getObjectByName('pipe-authored-assembly'));
   await page.locator('#collapse').click();
   await page.locator('#toggle').click();
   assert.equal(await page.locator('#opening').inputValue(),'0');
   assert((await page.locator('#flowSummary').innerText()).includes('2 / 3'));
  }
  console.log('PASS fixed anchor, SDK to physical ratio and angular response:',mode,distance??'pipes');
  await page.close();
 }
}finally{await browser.close();}
