import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const stable='https://mill-miya.github.io/wallpipe-ar/';
const candidate=new URL('spatial-v0103/',stable).href;
const browser=await chromium.launch({headless:true,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const desktop=await browser.newPage({viewport:{width:1100,height:800}});
 await desktop.goto(stable,{waitUntil:'domcontentloaded'});
 assert.match(await desktop.locator('script[src*="ar-shell"]').getAttribute('src'),/rev=quality1$/);
 await desktop.goto(candidate,{waitUntil:'domcontentloaded'});
 assert.match(await desktop.title(),/v0\.10\.3/);
 await desktop.waitForFunction(()=>document.querySelector('#app').dataset.preview==='true');
 await desktop.locator('#collapse').click();
 await desktop.locator('#toggle').click();
 assert.equal(await desktop.locator('#opening').inputValue(),'0');
 await desktop.close();
 const mobile=await browser.newPage({
  viewport:{width:390,height:844},isMobile:true,hasTouch:true,
  userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
 });
 await mobile.goto(candidate+'?spatialDebug=1&probe=cube&hands=off&reference=correct',{waitUntil:'domcontentloaded'});
 await mobile.waitForFunction(()=>window.XR8?.Threejs&&window.WallPipeSpatialDebug&&window.THREE,null,{timeout:45000});
 const api=await mobile.evaluate(()=>{
  const {XR8}=window;
  const bridge=XR8.Threejs.pipelineModule();
  return {version:XR8.version(),update:typeof bridge.onUpdate,render:typeof bridge.onRender,
   poseApi:typeof XR8.XrController.updateCameraProjectionMatrix,
   hitTest:typeof XR8.XrController.hitTest,probe:window.WallPipeSpatialDebug.probe,
   handsOff:window.WallPipeSpatialDebug.handsOff,correctFeatures:window.WallPipeSpatialDebug.correctFeatures};
 });
 assert.equal(api.update,'function');
 assert.equal(api.render,'function');
 assert.equal(api.poseApi,'function');
 assert(api.probe&&api.handsOff&&api.correctFeatures);
 assert.equal(await mobile.locator('#stage.running').count(),0,'Camera needs an explicit start');
 console.log('Deployed candidate, stable entry and live SDK API verified',JSON.stringify(api));
}finally{await browser.close();}
