import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const url = process.env.WALLPIPE_TEST_URL || 'http://127.0.0.1:8765/spatial-v0112/index.html';
const wasmUrl = new URL('./vendor/visloc_wasm_bg.wasm', url).href;
const browser = await chromium.launch({ headless: true });
try {
  const entry = await browser.newPage();
  assert((await entry.goto(new URL('../index.html', url).href))?.ok());
  await entry.getByText('起動版を選ぶ', {exact:true}).click();
  assert.equal(await entry.getByRole('link', {name: '通常', exact:true}).getAttribute('href'), './index.html');
  assert.equal(await entry.getByRole('link', {name: '試験拡張版', exact:true}).getAttribute('href'), './spatial-v0112/index.html');
  await entry.close();
  if (!process.env.WALLPIPE_SKIP_ENGINE) {
  const engine = await browser.newPage();
  if (process.env.WALLPIPE_VIO_WASM) {
    const wasm = await readFile(process.env.WALLPIPE_VIO_WASM);
    await engine.route(wasmUrl, route => route.fulfill({ body: wasm, headers: {
      'content-type': 'application/wasm', 'access-control-allow-origin': '*'
    } }));
  }
  assert((await engine.goto(url))?.ok());
  await engine.locator('#app[data-preview="true"]').waitFor();
  assert(await engine.locator('#overlay').isVisible());
  assert(await engine.locator('#start').isHidden());
  assert.equal(await engine.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./vio-worker.mjs', location.href), { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('VIO engine timeout')); }, 20000);
    const finish = event => { clearTimeout(timeout); worker.terminate(); resolve(event.data); };
    worker.onmessage = finish;
    worker.onerror = event => { clearTimeout(timeout); worker.terminate(); reject(new Error(event.message)); };
    worker.postMessage({ type: 'load' });
  })).then(result => result.type === 'ready' ? 'ready' : result.message), 'ready');
  await engine.close();
  console.log('PASS genuine WebAssembly boots in a Chromium module worker');
  }

  if (!process.env.WALLPIPE_ENGINE_ONLY) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, userAgent: 'iPhone Safari', acceptDownloads: true });
  await page.addInitScript(() => {
    const originalCallback = HTMLVideoElement.prototype.requestVideoFrameCallback;
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      if (this.testNotified) return 0;
      this.testNotified = true;
      return originalCallback.call(this, callback);
    };
    window.vioPose = { camera: [Math.SQRT1_2,Math.SQRT1_2,0,0,0,0,0], status: 'track', resets: 0 };
    window.DeviceMotionEvent = class extends Event {
      static async requestPermission() { return window.testMotionPermission ?? 'granted'; }
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 640;
      const context = canvas.getContext('2d');
      window.testStream = canvas.captureStream(30);
      let index = 0;
      setInterval(() => {
        context.fillStyle = window.blackFrame ? '#000000' : (index++ % 2 ? '#334455' : '#445566');
        context.fillRect(0,0,480,640);
        window.dispatchEvent(Object.assign(new Event('devicemotion'), {
          accelerationIncludingGravity: { x:0,y:9.81,z:0 }, rotationRate: { alpha:0,beta:0,gamma:0 }
        }));
      }, 17);
      return window.testStream;
    };
    window.Worker = class {
      closed = false;
      postMessage(message) {
        let reply;
        if (message.type === 'load') {
          window.releaseWorker = () => this.onmessage({ data:{ type:'ready' } });
        }
        if (message.type === 'frame') {
          reply = { type:'pose', t:message.t, connected:20, ms:1, ...structuredClone(window.vioPose) };
        }
        if (reply) setTimeout(() => { if (!this.closed) this.onmessage({ data:reply }); }, 0);
      }
      terminate() { this.closed = true; }
    };
  });
  assert((await page.goto(url))?.ok());
  assert.match(await page.title(), /v0\.10\.12/);
  const action = name => page.getByRole('button', { name, exact: true });
  const start = action('ARカメラを開始');
  await page.evaluate(() => { window.testMotionPermission = 'denied'; });
  await start.click();
  await page.getByText('モーションセンサーの許可が必要です。', { exact:true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#camera').currentTime > 0);
  assert(await page.locator('#camera').isVisible());
  if (!(await page.locator('#panel').isVisible())) await page.locator('#collapse').click();
  if (!(await action('停止').isVisible())) await page.getByText('配置・空間認識', {exact:true}).click();
  await action('停止').click();
  await page.evaluate(() => { window.testMotionPermission = 'granted'; window.blackFrame = true; document.querySelector('#camera').testNotified = false; });
  await start.click();
  if (!(await page.locator('#panel').isVisible())) await page.locator('#collapse').click();
  await page.getByText("起動診断", {exact:true}).click();
  await page.getByText(/黒画像の疑い/).waitFor();
  assert(await page.locator('#camera').isVisible());
  assert(await page.locator('#image').isHidden());
  assert(await page.locator('#place').isHidden());
  await page.evaluate(() => { window.releaseWorker(); window.blackFrame = false; });
  await page.locator('#stage.can-place').waitFor();
  assert(await page.locator('#targetReticle').isVisible());
  await action('この向きに配管を配置').click();
  assert(await action('配置を解除').isVisible());
  assert(await page.locator('#image').isVisible());
  const display = await page.evaluate(() => {
    const image = document.querySelector('#image');
    const overlay = document.querySelector('#overlay');
    return {image:[image.width,image.height],overlay:[overlay.width,overlay.height],
      scale:document.querySelector('#pipeScale').value};
  });
  assert.deepEqual(display,{image:[480,640],overlay:[720,960],scale:'1.85'},
    'Display retains source detail while geometry uses 2x tracking resolution');
  await page.evaluate(()=>{
    const scale=document.querySelector('#pipeScale');
    scale.value='2.25'; scale.dispatchEvent(new Event('change'));
  });
  assert(await page.locator('#overlay').isVisible(),'Resizing preserves the active placement');

  await action('測定点を記録').click();
  await page.getByText('通水系統 3 / 3', {exact: true}).waitFor();
  await action('選択したバルブを閉める').click();
  await page.getByText('通水系統 2 / 3', {exact: true}).waitFor();
  await action('空調').click();
  await page.getByText('3Dモデル準備済み', {exact:true}).waitFor();
  assert(await page.locator('#overlay').isVisible());
  await action('工場').click();
  await page.getByText('3Dモデル準備済み', {exact:true}).waitFor();
  assert(await page.locator('#overlay').isVisible());
  await page.evaluate(() => { window.vioPose.camera[4] = .5; });
  await page.waitForTimeout(800);
  // Synthetic full orbit around the original fixed anchor. T_w_c is a
  // camera-to-world quaternion; rotate around world Z while looking inward.
  for (const degrees of [90,180,270,360]) {
    await page.evaluate(deg => {
      const a=deg*Math.PI/180, c=Math.cos(-a/2), s=Math.sin(-a/2), h=Math.SQRT1_2;
      window.vioPose.camera=[c*h,c*h,s*h,s*h,1.3*Math.sin(a),-1.3+1.3*Math.cos(a),0];
    }, degrees);
    await page.waitForTimeout(550);
  }
  const [download] = await Promise.all([page.waitForEvent('download'), action('ログを保存').click()]);
  const data = JSON.parse(await readFile(await download.path(), 'utf8'));
  const anchor = data.frames.find(frame => frame.event === 'placement');
  assert(Math.abs(anchor.anchorWorld[1] + 1.3) < 1e-6 && Math.abs(anchor.anchorWorld[2]) < 1e-6);
  assert.equal(data.diagnostics.callbacks, 1);
  assert(data.diagnostics.polledFrames > 2);
  assert(data.diagnostics.replies > 2);
  const frame = data.frames.findLast(row => row.relativeCamera?.[0] === .5);
  assert(frame?.centerNdc?.[0] < -.1, JSON.stringify(data.frames.slice(-4)));
  for (const angle of [-90,180,90,0]) {
    const row = data.frames.findLast(f=>f.orbit &&
      Math.abs(Math.abs(angle)===180 ? Math.abs(f.orbit.angleDeg)-180 : f.orbit.angleDeg-angle)<1 &&
      Math.abs(f.orbit.radiusM-1.3)<.01 && f.centerNdc?.every(v=>Math.abs(v)<.02));
    assert(row, 'Fixed anchor must remain centered at synthetic orbit angle '+angle);
  }
  await page.evaluate(() => { window.vioPose.status = 'coast'; });
  await page.getByText('映像による追跡を喪失しました。', { exact:false }).waitFor();
  assert(await action('測定点を記録').isDisabled());
  assert(await page.locator('#image').isHidden());
  await page.evaluate(() => { window.vioPose.resets++; window.vioPose.status = 'track'; });
  await page.getByText('追跡中。距離を選び、配管を配置してください。').waitFor();
  assert(await action('測定点を記録').isDisabled());
  if (!(await page.locator('#panel').isVisible())) await page.locator('#collapse').click();
  if (!(await action('停止').isVisible())) await page.getByText('配置・空間認識', {exact:true}).click();
  await action('停止').click();
  assert.equal(await page.evaluate(() => window.testStream.getTracks()[0].readyState), 'ended');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  console.log('PASS camera permission, fixed-anchor parallax, full orbit, coast, reset, JSON log and camera cleanup');
  }
} finally {
  await browser.close();
}
