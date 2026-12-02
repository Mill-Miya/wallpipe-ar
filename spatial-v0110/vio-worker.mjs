import init, { Vio } from '../spatial-v0109/vendor/visloc_wasm.mjs';

const engineUrl = 'https://rsasaki0109.github.io/visloc-rs/slam/pkg/visloc_wasm_bg.wasm';
const engineIntegrity = 'sha256-Ubs5Hb06fa3VoBgEuoM0RT4FamZOJLDSwK0I2Az3TrQ=';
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
        const response = await fetch(engineUrl, { integrity: engineIntegrity });
        if (!response.ok) throw new Error('VIOエンジンを取得できませんでした');
        await init({ module_or_path: await response.arrayBuffer() });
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
