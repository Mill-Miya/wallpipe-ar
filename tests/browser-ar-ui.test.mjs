import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const base = process.env.WALLPIPE_TEST_URL || 'http://127.0.0.1:8765/';
const browserArgs = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];
const launch = () => chromium.launch({headless:true, args:browserArgs});

async function installXRFixture(page, supported = true) {
  await page.addInitScript(()=>Object.defineProperty(navigator,'userAgent',{value:'iPhone Safari'}));
  // Simulate only 8th Wall's device and tracking callbacks. Three.js, the
  // placement code, generated network and the GLB loaders run normally.
  await page.route('**/xrextras.js', route => route.fulfill({
    contentType:'application/javascript',
    body:'window.XRExtras={FullWindowCanvas:{pipelineModule:()=>({})}};'
  }));
  await page.route('**/xr.js', route => route.fulfill({
    contentType:'application/javascript',
    body:`
      let modules, scene, camera;
      const empty = {pipelineModule:()=>({})};
      const sdkCamera={
        name:'threejs',
        onUpdate({processCpuResult}){
          const {position,rotation,intrinsics}=processCpuResult.reality;
          camera.position.copy(position);camera.quaternion.copy(rotation);
          camera.projectionMatrix.fromArray(intrinsics);
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
          camera.updateMatrixWorld(true);
        }
      };
      window.xrRuns = 0; window.xrStops = 0;
      window.XR8 = {
        GlTextureRenderer: empty,
        Threejs: {pipelineModule:()=>sdkCamera, xrScene:()=>({scene,camera})},
        XrController: {...empty, configure(){}, updateCameraProjectionMatrix({origin}){
          window.xrOriginHeight=origin.y;
        }, recenter(){}},
        XrConfig: {device:()=>({MOBILE:'mobile'}),camera:()=>({BACK:'back'})},
        XrDevice: {isDeviceBrowserCompatible:()=>${supported}},
        addCameraPipelineModules(value){ modules=value; },
        run({canvas,allowedDevices}){
          if (allowedDevices!=='mobile') throw Error('World tracking requires MOBILE');
          window.xrRuns++;
          canvas.style.zIndex='999';
          scene=new THREE.Scene(); window.xrScene=scene; camera=new THREE.PerspectiveCamera(60,canvas.clientWidth/canvas.clientHeight,.01,100);
          window.xrCamera=camera;
          const world=modules.at(-1);
          world.onStart();
          const baseProjection=camera.projectionMatrix.toArray();
          const basePose={x:0,y:1.6,z:0}, identity={x:0,y:0,z:0,w:1};
          window.xrMove=(position=basePose,rotation=identity,intrinsics=baseProjection,trackingStatus='NORMAL',worldPoints)=>{
            const frame={processCpuResult:{reality:{trackingStatus,position,rotation,intrinsics,worldPoints}}};
            for(const module of modules)module.onUpdate?.(frame);
            for(const module of modules)module.onRender?.(frame);
          };
          window.xrTrack=()=>{for(let i=0;i<30;i++)window.xrMove();};
          window.xrLose=()=>{for(let i=0;i<3;i++)window.xrMove({x:3,y:1.6,z:0},identity,baseProjection,'LIMITED');};
          window.xrDetach=()=>world.onDetach();
          window.xrFail=()=>world.onCameraStatusChange({status:'failed'});
        },
        stop(){ window.xrStops++; window.xrDetach(); }
      };
      window.dispatchEvent(new Event('xrloaded'));
    `
  }));
}

async function checkLayout(page, panelOpen) {
  const layout = await page.evaluate(() => {
    const bounds = selector => {
      const node = document.querySelector(selector);
      if (!node.getClientRects().length) return null;
      const r = node.getBoundingClientRect();
      return {left:r.left, right:r.right, top:r.top, bottom:r.bottom, height:r.height,
        reachable:node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
    };
    return {width:innerWidth,height:innerHeight,docWidth:document.documentElement.scrollWidth,
      canvas:bounds('#arCanvas'),header:bounds('.topbar'),panel:bounds('#panel'),dock:bounds('.dock'),
      controls:['#quickAction','#forcePlace','#reset','#collapse'].map(bounds).filter(Boolean)};
  });
  assert.equal(Boolean(layout.panel),panelOpen);
  assert.equal(layout.docWidth,layout.width,'Document should not scroll horizontally');
  assert.equal(layout.canvas.height,layout.height,'Camera fills the viewport');
  for (const el of [layout.dock,...layout.controls,layout.panel].filter(Boolean)) {
    assert(el.left>=0&&el.right<=layout.width+1&&el.top>=layout.header.bottom-1&&el.bottom<=layout.height+1,
      'Controls remain inside the workspace: '+JSON.stringify(layout));
  }
  const overlaps = (a,b) => Math.min(a.right,b.right)>Math.max(a.left,b.left)+1 &&
    Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1;
  if (layout.panel) assert(!overlaps(layout.panel,layout.dock),'Panel must not cover the action dock');
  for (const [i,el] of layout.controls.entries()) {
    assert(el.reachable&&el.height>=44,'Visible dock control must have a 44px hit area');
    assert(layout.controls.slice(i+1).every(other=>!overlaps(el,other)),'Dock controls must not overlap');
  }
}

for (const [width,height] of [[1440,900],[820,1180],[768,1024],[390,844],[320,568],[667,375]]) {
  const browser = await launch();
  try {
    const page = await browser.newPage({viewport:{width,height}});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('requestfailed',request=>errors.push(request.url()+': '+request.failure()?.errorText));
    page.on('response',response=>{if(response.status()>=400)errors.push(response.status()+' '+response.url());});
    await installXRFixture(page);
    if (width===390) await page.clock.install();
    const entry = width===820 ? new URL('ar-hand.html?rev=old',base).href : base;
    await page.goto(entry,{waitUntil:'domcontentloaded'});
    const action = page.locator('#quickAction');
    const settings = page.locator('#collapse');
    const verify = async (phase,open) => {
      await page.waitForFunction(phase=>document.querySelector('#app').dataset.phase===phase,phase);
      // ResizeObserver updates the panel limit after dock text/buttons reflow.
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await checkLayout(page,open);
    };

    await verify('idle',false);
    assert.equal(page.url(),entry,'Entry should stay at its original URL');
    assert.equal(await page.evaluate(()=>window.xrRuns),0,'Loading the app must not start the camera');
    assert.equal(await page.getByRole('button',{name:'ARカメラを開始',exact:true}).count(),1);
    const brand = page.getByRole('link',{name:/Mill-Miyaのポートフォリオ/});
    assert.equal(await brand.getAttribute('href'),'https://mill-miya.github.io/');
    assert.equal(await brand.getAttribute('target'),'_blank');
    await page.waitForFunction(()=>document.querySelector('.maker img').naturalWidth>0);

    if (width===390) await page.screenshot({path:'/tmp/wallpipe-ui-mobile.png'});
    await settings.focus();
    await page.keyboard.press('Enter');
    await verify('idle',true);
    assert.equal(await settings.getAttribute('aria-expanded'),'true');
    if (width===390) await page.screenshot({path:'/tmp/wallpipe-ui-mobile-panel.png'});
    await page.keyboard.press('Escape');
    assert.equal(await settings.evaluate(el=>document.activeElement===el),true);
    await verify('idle',false);

    await settings.click();
    await action.click();
    await verify('scanning',true);
    assert.equal(await page.evaluate(()=>window.xrOriginHeight),1.6,'XR origin must have a nonzero initial camera height');
    assert.equal(await page.evaluate(()=>window.xrRuns),1);
    await settings.click();
    await verify('scanning',false);
    if (width===390) {
      await page.locator('#forcePlace').click();
      await verify('placed',false);
      await settings.click();
      await page.locator('#toggle').click();
      assert.equal(await page.locator('#opening').inputValue(),'0');
      await page.locator('#toggle').click();
      await settings.click();
      await page.locator('#reset').click();
      await verify('scanning',false);
    }
    if (width===390) {
      await page.clock.fastForward(12100);
      await page.getByRole('button',{name:'空間認識をやり直す',exact:true}).waitFor();
      await action.click();
      await verify('scanning',false);
      assert.equal(await action.isVisible(),false);
    }
    await page.evaluate(()=>window.xrTrack());
    await verify('place',false);
    await settings.click();
    await verify('place',true);
    await action.click();
    await verify('placed',true);
    const worldInvariant=await page.evaluate(()=>{
      const anchor=window.xrScene.getObjectByName('wallpipe-fixed-world-anchor');
      const camera=window.xrCamera, {Vector3,Euler,Quaternion,Matrix4,PerspectiveCamera}=THREE;
      anchor.updateMatrixWorld(true);
      const before=anchor.matrixWorld.toArray();
      const original=camera.position.clone();
      const target=anchor.getWorldPosition(new Vector3());
      const front=target.clone().project(camera);
      const frontSize=target.clone().add(new Vector3(.1,0,0)).project(camera).x-front.x;
      const rotation=new Quaternion().setFromEuler(new Euler(.23,-.35,.18));
      window.xrMove(original,rotation);
      const pureRotation=camera.position.equals(original)&&camera.quaternion.angleTo(rotation)<1e-6;
      window.xrMove(original.clone().add(new Vector3(.5,0,0)));
      const side=target.clone().project(camera);
      const lateral=side.x<front.x-.1&&Math.abs(side.y-front.y)<1e-6&&camera.quaternion.angleTo(new Quaternion())<1e-6;
      window.xrMove(original.clone().add(new Vector3(0,.5,0)));
      const vertical=target.clone().project(camera).y<front.y-.1;
      window.xrMove(original.clone().add(new Vector3(0,0,-.5)));
      const near=target.clone().add(new Vector3(.1,0,0)).project(camera).x-target.clone().project(camera).x;
      window.xrMove(original.clone().add(new Vector3(0,0,.5)));
      const far=target.clone().add(new Vector3(.1,0,0)).project(camera).x-target.clone().project(camera).x;
      const faces=[];
      const projectors=[];
      for(const offset of [[1,0,0],[0,0,-1],[0,1,0],[0,-1,0]]){
       const direction=new Vector3(...offset);
       const observer=target.clone().add(direction);
       const view=new PerspectiveCamera();
       if(direction.y)view.up.set(0,0,1);
       view.position.copy(observer);view.lookAt(target);view.updateMatrixWorld(true);
       window.xrMove(observer,view.quaternion);
       faces.push(camera.position.clone().sub(target).normalize().dot(direction)>.999&&
        Math.hypot(target.clone().project(camera).x,target.clone().project(camera).y)<1e-6);
       projectors.push(new Vector3(.2,0,.1).applyMatrix4(anchor.matrixWorld).project(camera).toArray());
      }
      window.xrMove(original);
      const returned=target.clone().project(camera).distanceTo(front)<1e-6;
      anchor.updateMatrixWorld(true);
      const after=anchor.matrixWorld.toArray();
      const intrinsics=camera.projectionMatrix.toArray();intrinsics[8]=.23;intrinsics[9]=-.17;
      window.xrMove(original,new Quaternion(),intrinsics);
      const ray=window.WallPipeSpatialPose.centerRay(THREE,camera,new Matrix4());
      const center=original.clone().addScaledVector(ray,1.3).project(camera);
      const reticle=Math.hypot(center.x,center.y)<1e-6;
      const placement=window.WallPipeSpatialPose.createPlacementFrame(THREE);
      placement.capture(anchor);
      const relative=placement.relativeTo(camera);
      const relativeOK=Math.abs(Math.hypot(...relative.position)-target.distanceTo(original))<1e-6;
      window.xrMove(original);
      return {before,after,pureRotation,lateral,vertical,nearFar:near>frontSize&&frontSize>far,
       faces,uniqueViews:new Set(projectors.map(value=>JSON.stringify(value))).size,returned,reticle,relativeOK};
    });
    assert.deepEqual(worldInvariant.before,worldInvariant.after,'6DoF may change only the observer');
    for(const behavior of ['pureRotation','lateral','vertical','nearFar','returned','reticle','relativeOK'])
      assert(worldInvariant[behavior],behavior);
    assert(worldInvariant.faces.every(Boolean)&&worldInvariant.uniqueViews===4,'Correct side, rear, top and bottom views');
    if(width===390){
      const recovery=await page.evaluate(()=>{
        const anchor=window.xrScene.getObjectByName('wallpipe-fixed-world-anchor');
        const scale=document.querySelector('#placeScale');
        const origin=anchor.position.toArray();
        scale.value='1.25';
        scale.dispatchEvent(new Event('input'));
        const resized=anchor.scale.x===1.25&&anchor.position.toArray().every((v,i)=>v===origin[i]);
        window.xrLose();
        const hidden=!anchor.visible;
        window.xrTrack();
        return {resized,hidden,restored:anchor.visible&&anchor.position.toArray().every((v,i)=>v===origin[i])};
      });
      assert.deepEqual(recovery,{resized:true,hidden:true,restored:true});
      const pixels=await page.evaluate(()=>{
        const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
        renderer.setSize(120,120);
        const probeScene=new THREE.Scene();
        const materials=[0xff0000,0x00ff00,0x0000ff,0xffff00,0xff00ff,0x00ffff]
          .map(color=>new THREE.MeshBasicMaterial({color}));
        const probe=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2),materials);
        const anchor=window.xrScene.getObjectByName('wallpipe-fixed-world-anchor');
        probe.position.copy(anchor.position);
        probeScene.add(probe);
        const camera=window.xrCamera;
        const start=camera.position.clone(),startRotation=camera.quaternion.clone();
        const gl=renderer.getContext(),pixel=new Uint8Array(4),results=[];
        for(const [x,y,z] of [[0,0,1],[1,0,0],[0,0,-1],[0,1,0],[0,-1,0]]){
          const aim=new THREE.PerspectiveCamera();
          if(y)aim.up.set(0,0,1);
          aim.position.copy(probe.position).add(new THREE.Vector3(x,y,z));aim.lookAt(probe.position);
          window.xrMove(aim.position,aim.quaternion);
          renderer.render(probeScene,camera);gl.readPixels(60,60,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          results.push(Array.from(pixel.slice(0,3)));
        }
        window.xrMove(start,startRotation);
        probe.geometry.dispose();
        for(const material of materials)material.dispose();
        renderer.dispose();
        return results;
      });
      assert.deepEqual(pixels,[[255,0,255],[255,0,0],[0,255,255],[0,0,255],[255,255,0]],
        'WebGL draws different physical faces from front, side, rear, high and low positions');
    }
    assert.equal(await page.locator('#valveControls').isVisible(),true);
    await page.locator('#toggle').click();
    assert.equal(await page.locator('#opening').inputValue(),'0');
    await page.locator('[data-mode="air"]').click();
    assert.equal(await page.locator('#opening').inputValue(),'100');
    await page.locator('[data-mode="plant"]').click();
    assert.equal(await page.locator('[data-mode="plant"]').getAttribute('aria-pressed'),'true');
    await settings.click();
    await verify('placed',false);
    await page.locator('#reset').click();
    await verify('place',false);
    await page.evaluate(()=>window.xrFail());
    await verify('error',false);
    assert.deepEqual(await page.evaluate(()=>({
      stops:window.xrStops,
      anchor:!!window.xrScene.getObjectByName('wallpipe-fixed-world-anchor'),
      mask:!!window.xrCamera.getObjectByName('wallpipe-hand-depth-only-mask')
    })),{stops:1,anchor:false,mask:false});
    await settings.click();
    await verify('error',true);
    assert.equal(await action.innerText(),'ページを再読み込み');
    assert.equal(await action.isEnabled(),true);
    await page.evaluate(async()=>{
      await Promise.all(['ball','gate','butterfly','control'].map(type=>window.WallPipeValveAssets.loadValveModel(type)));
    });
    assert.deepEqual(errors,[],`Browser errors (${width}×${height})`);
    console.log(`PASS: ${width}×${height} explicit start, scan, placement, reset and failure with panel layout`);
  } finally {
    await browser.close();
  }
}
const browser = await launch();
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  await installXRFixture(page,false);
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.querySelector('#app').dataset.phase==='unsupported');
  assert.equal(await page.locator('#quickAction').isVisible(),false);
  const preview = page.getByRole('link',{name:/配管の3Dプレビュー/});
  assert.match(await preview.getAttribute('href'),/pipe-preview\.html$/);
  const response = await page.request.get(new URL(await preview.getAttribute('href'),base).href);
  assert.equal(response.ok(),true);
  await page.screenshot({path:'/tmp/wallpipe-ui-desktop.png'});
  console.log('PASS: unsupported device reaches 3D preview without camera use');
} finally {
  await browser.close();
}

const desktop=await launch();
try{
 const page=await desktop.newPage({viewport:{width:1440,height:900}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{Math.random=()=>.3;});
 await page.goto(base,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('#app').dataset.preview==='true');
 assert.equal(await page.locator('#quickAction').isVisible(),false);
 await page.locator('#collapse').click();
 assert(await page.locator('#valveControls').isVisible());
 await page.locator('#toggle').click();
 assert.equal(await page.locator('#opening').inputValue(),'0');
 await page.locator('#toggle').click();
 // Project the deterministic first valve's handle using the preview camera.
 const point=await page.evaluate(()=>{
  const THREE=window.THREE;
  const network=window.WallPipeEngine.makeNetwork({mode:'water',surface:'wall',seed:(.3*4294967295)>>>0});
  const fit=window.WallPipeValvePlacement.mounting(network,0);
  const camera=new THREE.PerspectiveCamera(45,innerWidth/innerHeight,.01,100);
  camera.position.set(.2,.1,3.4);camera.lookAt(0,0,.06);camera.updateMatrixWorld();
  const z={ball:.177,gate:.255,butterfly:.181,control:.250}[fit.type];
  const p=new THREE.Vector3(fit.x,fit.y,fit.z+z*fit.radialScale).project(camera);
  return {x:(p.x+1)*innerWidth/2,y:(1-p.y)*innerHeight/2};
 });
 await page.mouse.click(point.x,point.y);
 assert.equal(await page.locator('#opening').inputValue(),'0','Click on the rendered valve must close it');
 await page.screenshot({path:'/tmp/wallpipe-desktop-interactive.png'});
 assert.deepEqual(errors,[]);
 console.log('PASS desktop default 3D, rendered-valve click and slider controls');
}finally{await desktop.close();}

const referenceBrowser=await launch();
try{
 for(const apply of [false,true]){
  const page=await referenceBrowser.newPage({viewport:{width:390,height:844}});
  await installXRFixture(page);
  await page.clock.install();
  await page.goto(base+'?spatialDebug=1&probe=cube&hands=off'+(apply?'&reference=correct':''));
  const action=page.locator('#quickAction');
  await action.click();
  await page.evaluate(()=>window.xrTrack());
  const sample=async(shifted)=>{
   await page.clock.runFor(180);
   await page.evaluate(shifted=>{
    const dx=shifted?.14:0,dy=shifted?.12:0,dz=shifted?-.07:0;
    const worldPoints=Array.from({length:20},(_,id)=>({id,confidence:1,
     position:{x:(id%5)*.2+dx,y:1+Math.floor(id/5)*.16+dy,z:-2+(id%3)*.12+dz}}));
    window.xrMove({x:dx,y:1.6+dy,z:dz},undefined,undefined,undefined,worldPoints);
   },shifted);
  };
  for(let i=0;i<4;i++)await sample(false);
  await action.click();
  const cube=()=>page.evaluate(()=>{
   const anchor=window.xrScene.getObjectByName('wallpipe-fixed-world-anchor');
   const world=anchor.getWorldPosition(new THREE.Vector3());
   return {world:world.toArray(),fixed:anchor.position.toArray(),projection:world.project(window.xrCamera).toArray(),
    log:window.WallPipeSpatialDebug.snapshot()};
  });
  const before=await cube();
  for(let i=0;i<2;i++)await sample(true);
  assert.deepEqual((await cube()).world,before.world,'A short disagreement may not move the reference');
  await sample(true);
  const after=await cube();
  assert.deepEqual(after.fixed,before.fixed,'Local placement is immutable');
  const frame=after.log.records.findLast(event=>event.event==='shared-map-translation');
  assert.equal(frame?.applied,apply);
  const difference=Math.max(...after.projection.map((value,i)=>Math.abs(value-before.projection[i])));
  assert(apply?difference<1e-6:difference>.05,'Coherent map jump should cancel only in the opt-in experiment');
  await page.evaluate(()=>window.xrMove({x:.14,y:1.72,z:-.07},undefined,undefined,undefined,[]));
  assert.deepEqual((await cube()).world,after.world,'Unmatched features may not move the current reference');
  await page.close();
 }
 console.log('PASS: SDK map translation is recorded by default and canceled only by the isolated cube experiment');
}finally{await referenceBrowser.close();}
