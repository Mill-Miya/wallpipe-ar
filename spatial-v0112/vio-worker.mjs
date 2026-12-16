import init, { Vio } from './vendor/visloc_wasm.mjs';

const engineUrl = new URL('./vendor/visloc_wasm_bg.wasm', import.meta.url);
const engineHash = 'd33b4faa66c988a58c1cc9bc6a9fb186b7a6e091ee9f98db5902d7b8d9174e6f';
let vio;
let pending;

function processFrame() {
  if (!pending || !vio.ready(pending.t)) return;
  const { t, gray } = pending;
  pending = null;
  const start = performance.now();
  const result = vio.process(t, new Uint8Array(gray));
  postMessage({
    type: 'pose', t, camera: [...result.camera], status: result.status, resets: result.resets,
    connected: result.connected, ms: performance.now() - start
  });
}

self.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'load': {
        const response = await fetch(engineUrl);
        if (!response.ok) throw new Error('VIOエンジンを取得できませんでした: HTTP '+response.status);
        const bytes = await response.arrayBuffer();
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
        if (digest !== engineHash) throw new Error('VIOエンジンの整合性を確認できませんでした');
        await init({ module_or_path: bytes });
        postMessage({ type: 'ready' });
        break;
      }
      case 'start':
        vio = new Vio(data.rig, undefined);
        vio.setWatchdog({ enabled: true, stillStart: true });
        break;
      case 'imu':
        vio.pushImu(new Float64Array(data.samples));
        processFrame();
        break;
      case 'frame':
        pending = data;
        processFrame();
        break;
    }
  } catch (error) {
    postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
