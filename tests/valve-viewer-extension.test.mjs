import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const base = process.env.WALLPIPE_TEST_URL || 'http://127.0.0.1:8765';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
});
try {
  for (const [mobile, fallback] of [[false, false], [true, false], [true, true]]) {
    const page = await browser.newPage({
      viewport: mobile ? {width:390,height:844} : {width:1200,height:850},
      isMobile: mobile, hasTouch: mobile
    });
    const errors = [];
    const permissions = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('recordPermissionRequest', name => permissions.push(name));
    await page.addInitScript(() => {
      if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = () => window.recordPermissionRequest('camera');
      if (window.DeviceMotionEvent) DeviceMotionEvent.requestPermission = () => window.recordPermissionRequest('motion');
    });
    if (fallback) await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (name, ...args) {
        return name === 'webgl' ? null : getContext.call(this, name, ...args);
      };
    });
    await page.goto(base + '/spatial-v0112/index.html');
    await page.locator('#collapse').click();
    await page.getByRole('navigation', {name:'表示を選ぶ'}).getByRole('link', {name:'バルブ3D'}).click();
    const canvas = page.locator('#model');
    const status = page.locator('#viewerStatus');
    const reset = page.getByRole('button', {name:'視点リセット'});
    const suffix = fallback ? '（簡易描画）' : '';
    await status.getByText('ボール弁を表示中' + suffix, {exact:true}).waitFor();
    assert.equal(await canvas.getAttribute('data-renderer'), fallback ? 'canvas2d' : 'webgl');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const snapshot = async () => createHash('sha256').update(await canvas.screenshot()).digest('hex');
    const reference = await canvas.screenshot();
    const baseline = createHash('sha256').update(reference).digest('hex');
    async function assertReset() {
      const current = await canvas.screenshot();
      const pixelDelta = await page.evaluate(async ([before, after]) => {
        async function pixels(url) {
          const img = new Image();
          img.src = 'data:image/png;base64,' + url;
          await img.decode();
          const stage = document.createElement('canvas');
          stage.width = img.width;
          stage.height = img.height;
          const context = stage.getContext('2d');
          context.drawImage(img, 0, 0);
          return context.getImageData(0, 0, img.width, img.height).data;
        }
        const [a, b] = await Promise.all([pixels(before), pixels(after)]);
        return a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;
      }, [reference.toString('base64'), current.toString('base64')]);
      assert(pixelDelta < .5, 'Mean pixel delta after reset: ' + pixelDelta);
    }
    for (const name of ['仕切弁', 'バタフライ弁', '調節弁', 'ボール弁']) {
      const option = page.getByRole('button', {name, exact:true});
      await option.click();
      await status.getByText(name + 'を表示中' + suffix, {exact:true}).waitFor();
      assert.equal(await option.getAttribute('aria-pressed'), 'true');
      if (name !== 'ボール弁') assert.notEqual(await snapshot(), baseline);
    }
    await assertReset();
    if (mobile) {
      const cdp = await page.context().newCDPSession(page);
      const box = await canvas.boundingBox();
      const x = Math.floor(box.x + box.width / 2);
      const y = Math.floor(box.y + box.height / 2);
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
      await send('touchStart', [{x,y,id:1}]);
      await send('touchMove', [{x:x + 100,y:y - 30,id:1}]);
      await send('touchEnd', []);
      const rotated = await snapshot();
      assert.notEqual(rotated, baseline);
      await send('touchStart', [{x:x-24,y,id:1},{x:x+24,y,id:2}]);
      await send('touchMove', [{x:x-65,y,id:1},{x:x+65,y,id:2}]);
      await send('touchEnd', []);
      assert.notEqual(await snapshot(), rotated);
      const scrollable = await page.evaluate(() => ({
        page: document.documentElement.scrollHeight > innerHeight,
        outsideCanvas: getComputedStyle(document.querySelector('aside')).touchAction
      }));
      assert.deepEqual(scrollable, {page:true,outsideCanvas:'auto'});
    } else {
      await canvas.focus();
      await page.keyboard.press('ArrowRight');
      const rotated = await snapshot();
      assert.notEqual(rotated, baseline);
      await page.keyboard.press('+');
      assert.notEqual(await snapshot(), rotated);
      await page.keyboard.press('Home');
      await assertReset();
      await canvas.hover();
      await page.mouse.wheel(0,-300);
      await page.waitForTimeout(100);
      assert.notEqual(await snapshot(), baseline);
    }
    await reset.click();
    await assertReset();
    await page.getByRole('link', {name:'開度を操作できる従来のバルブプレビュー'}).click();
    assert.equal(await page.locator('#opening').inputValue(), '100');
    assert.deepEqual(errors, []);
    assert.deepEqual(permissions, []);
    await page.close();
    console.log('PASS valve viewer:', fallback ? 'Canvas 2D fallback' : mobile ? 'mobile touch rotation and pinch' : 'desktop keyboard and wheel');
  }
} finally {
  await browser.close();
}
