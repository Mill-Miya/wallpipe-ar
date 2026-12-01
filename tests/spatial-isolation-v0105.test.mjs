import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const base=process.env.WALLPIPE_TEST_URL||'http://127.0.0.1:8765/spatial-v0105/index.html';
const browser=await chromium.launch({headless:true});
try{
 for(const [scenario,warmup,probe] of [['A',10,true],['5',5,true],['20',20,true],['30',30,true],['invalid 1',10,true],['pipes',10,false]]){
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
     window.fixtureMove=(x=0,rotation={x:0,y:0,z:0,w:1},status='NORMAL',height=1.6)=>{
      const position={x,y:height,z:0};
      camera.position.copy(position);camera.quaternion.copy(rotation);
      camera.updateMatrixWorld(true);
      world.onUpdate({processCpuResult:{reality:{position,rotation,intrinsics:camera.projectionMatrix.toArray(),
       trackingStatus:status}}});
      world.onRender();
     };
    }
   };
   window.dispatchEvent(new Event('xrloaded'));
  `}));
  await page.clock.install();
  const params='?spatialDebug=1'+(probe?'&probe=cube&hands=off':'')+(scenario==='A'||!probe?'':'&waitFrames='+(scenario==='invalid 1'?'1':warmup));
  const response=await page.goto(base+params);
  assert(response?.ok(), 'Candidate document must load: '+response?.status());
  assert.match(await page.title(),/v0\.10\.5/);
  await page.getByRole('button',{name:'ARカメラを開始',exact:true}).click();
  const phase=()=>page.locator('#app').getAttribute('data-phase');
  await page.evaluate(()=>{for(let i=0;i<35;i++)window.fixtureMove(0,undefined,'LIMITED')});
  assert.equal(await phase(),'scanning');
  await page.evaluate(warmup=>{for(let i=0;i<warmup-1;i++)window.fixtureMove()},warmup);
  assert.equal(await phase(),'scanning');
  await page.clock.runFor(400);
  await page.evaluate(()=>window.fixtureMove());
  assert.equal(await phase(),'place');
  assert.equal(await page.evaluate(()=>window.fixtureConfig.enableWorldPoints),undefined);
  await page.getByRole('button',{name:'この向きに配管を配置',exact:true}).click();
  if(!probe){
   await page.waitForFunction(()=>window.fixtureScene.getObjectByName('pipe-authored-assembly'));
   await page.locator('#collapse').click();
   await page.locator('#toggle').click();
   assert.equal(await page.locator('#opening').inputValue(),'0');
   assert((await page.locator('#flowSummary').innerText()).includes('2 / 3'));
  }
  const inspect=()=>page.evaluate(()=>{
   const anchor=window.fixtureScene.getObjectByName('wallpipe-fixed-world-anchor'),camera=window.fixtureCamera;
   const p=anchor.getWorldPosition(new THREE.Vector3());
   const logs=window.WallPipeSpatialDebug.snapshot().records;
   return {world:anchor.matrixWorld.toArray(),camera:camera.matrixWorld.toArray(),horizontal:p.project(camera).x,
    frame:logs.findLast(row=>row.event==='frame'),placement:logs.findLast(row=>row.event==='placement')};
  });
  await page.clock.runFor(200);
  await page.evaluate(()=>window.fixtureMove());
  const before=await inspect();
  assert.equal(before.placement.distance,1.3);
  assert.equal(before.placement.warmupFrames,warmup);
  assert.equal(before.placement.normalFrames,warmup);
  assert(before.placement.sinceNormalRunStartMs>=400);
  assert(before.placement.sinceCameraRequestMs>=before.placement.sinceNormalRunStartMs);
  assert.equal(before.placement.sdk.position.x,0);

  await page.clock.runFor(200);
  await page.evaluate(()=>window.fixtureMove(0,{x:0,y:Math.sin(.15),z:0,w:Math.cos(.15)}));
  assert(Math.abs((await inspect()).frame.horizontalViewAngle)<1e-6,'A rotation in place may not imitate lateral observation');
  await page.clock.runFor(200);
  await page.evaluate(()=>window.fixtureMove(.5));
  const after=await inspect();
  assert.deepEqual(after.world,before.world,'Target stays fixed as the camera moves');
  assert.equal(after.frame.sdk.position.x,.5);
  assert.equal(after.camera[12],.5);
  assert.equal(after.frame.cameraAfterRender.worldMatrix[12],.5);
  assert(after.horizontal<before.horizontal-.2);
  assert(Math.abs(after.frame.horizontalViewAngle-21.04)<.1,'50 cm of lateral motion at 1.3 m must change the viewpoint');
  assert.deepEqual(after.frame.displacementFromPlacement,[.5,0,0]);
  await page.clock.runFor(200);
  await page.evaluate(()=>window.fixtureMove(0,undefined,undefined,2.1));
  assert(Math.abs((await inspect()).frame.verticalViewAngle-21.04)<.1);
  await page.clock.runFor(200);
  await page.evaluate(()=>window.fixtureMove());
  assert.deepEqual((await inspect()).frame.displacementFromPlacement,[0,0,0]);
  await page.close();
  console.log('PASS fixed placement, lateral and vertical parallax, return and timing:',scenario);

 }
}finally{await browser.close();}
