import * as THREE from 'three';

const el = Object.fromEntries(['view','image','overlay','camera','status','start','stop','place',
  'distance','focal','checkpoint','save'].map(id => [id, document.getElementById(id)]));
const capture = document.createElement('canvas');
const image = el.image.getContext('2d');
const pixels = capture.getContext('2d', { willReadFrequently: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera();
const cube = new THREE.Mesh(new THREE.BoxGeometry(.18, .18, .18),
  [0xe0605a,0x822d39,0x57bd79,0x285c44,0x65aaff,0x273881]
    .map(color => new THREE.MeshBasicMaterial({color})));
scene.add(cube);

const halfTurn = new THREE.Quaternion(1, 0, 0, 0);
const cameraWorldPosition = new THREE.Vector3();
const anchor = new THREE.Vector3();
const forward = new THREE.Vector3();
const screenCenter = new THREE.Vector3();
const origin = new THREE.Vector3();
const limit = 3600;
let renderer, session, records, count = 0;

function status(text) {
  el.status.textContent = text;
}

function log(event, values = {}) {
  records[count++ % limit] = { event, atMs: performance.now(), ...values };
  el.save.disabled = false;
}

function isPortrait() {
  return ((screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360 === 0;
}

function stop(note = '停止しました。') {
  const current = session;
  session = null;
  if (current) {
    clearTimeout(current.startTimeout);
    current.worker?.terminate();
    current.stream?.getTracks().forEach(track => track.stop());
    if (current.videoCallback) el.camera.cancelVideoFrameCallback(current.videoCallback);
    cancelAnimationFrame(current.raf);
    window.removeEventListener('devicemotion', current.motion);
    log('stop', { note });
  }
  el.camera.srcObject = null;
  renderer?.clear();
  el.start.disabled = el.focal.disabled = false;
  el.place.disabled = el.checkpoint.disabled = el.stop.disabled = true;
  status(note);
}

function applyPose(pose) {
  const [w, x, y, z, tx, ty, tz] = pose.camera;
  cameraWorldPosition.set(tx, ty, tz);
  camera.quaternion.set(x, y, z, w).normalize().multiply(halfTurn);
}

function renderPose(current, pose) {
  renderer.clear();
  if (!current.placed || !pose) return null;
  applyPose(pose);
  camera.position.copy(cameraWorldPosition).sub(anchor);
  camera.updateMatrixWorld();
  renderer.render(scene, camera);
  if (screenCenter.copy(origin).applyMatrix4(camera.matrixWorldInverse).z >= 0) return null;
  return screenCenter.copy(origin).project(camera).toArray().slice(0, 2);
}

function acceptPose(current, result) {
  current.waiting = false;
  image.drawImage(capture, 0, 0);
  const restart = (current.resets !== undefined && current.resets !== result.resets) ||
    result.status.startsWith('reset');
  if (restart && current.placed) {
    log('anchor-invalidated', { resets: result.resets, status: result.status });
    current.placed = false;
  }
  current.resets = result.resets;
  const tracked = result.status === 'track' && result.connected > 0 && result.camera.length === 7 &&
    result.camera.every(Number.isFinite) && Math.abs(Math.hypot(...result.camera.slice(0, 4)) - 1) < .05;
  current.pose = tracked ? result : null;
  current.poseAt = performance.now();
  el.place.disabled = !tracked;
  el.checkpoint.disabled = !current.placed || !tracked;
  const center = renderPose(current, current.pose);
  if (tracked) {
    status(current.placed ? '追跡中。固定物と立方体の位置を比べてください。' :
      '追跡中。距離を選び、立方体を配置してください。');
  } else if (restart || result.status === 'coast') {
    status('映像による追跡を喪失しました。周囲の模様をゆっくり映してください。');
  } else {
    status('初期化中。最初に端末を静止し、その後ゆっくり横へ動かしてください。');
  }
  log('frame', {
    tNs: result.t, state: result.status, camera: result.camera, resets: result.resets,
    processingMs: result.ms, captureToResultMs: current.poseAt - current.frameSentAt,
    connected: result.connected, centerNdc: center,
    relativeCamera: current.placed && tracked ? camera.position.toArray() : null
  });
}

function postImu(current, samples) {
  const payload = new Float64Array(samples);
  current.worker.postMessage({ type: 'imu', samples: payload.buffer }, [payload.buffer]);
}

function onMotion(current, event) {
  const { accelerationIncludingGravity: a, rotationRate: g } = event;
  if (!a || !g || ![a.x, a.y, a.z, g.alpha, g.beta, g.gamma].every(Number.isFinite)) return;
  const now = performance.now();
  const t = Math.round((Math.abs(event.timeStamp - now) < 1000 ? event.timeStamp : now) * 1e6);
  if (t <= current.lastImuTime) return;
  current.lastImuTime = t;
  // Portrait iOS WebKit axis convention used by the upstream iPhone demo.
  const radians = Math.PI / 180;
  const sample = [t, g.alpha * radians, g.beta * radians, g.gamma * radians, a.x, a.y, a.z];
  if (current.started) {
    for (let axis = 4; axis < 7; axis++) sample[axis] *= current.accelSign;
    postImu(current, sample);
  }
  else {
    current.imu.push(...sample);
    if (current.imu.length > 7 * 90) current.imu.splice(0, 7);
    beginIfReady(current);
  }
}

function beginIfReady(current) {
  if (current.started || !current.ready || !el.camera.videoWidth || current.imu.length < 7 * 15) return;
  let vertical = 0;
  for (let i = 5; i < current.imu.length; i += 7) vertical += current.imu[i];
  if (Math.abs(vertical) / (current.imu.length / 7) < 4) {
    status('初期化のため、スマートフォンを立てて静止させてください。');
    return;
  }
  current.accelSign = Math.sign(vertical);
  for (let i = 4; i < current.imu.length; i += 7) {
    for (let axis = 0; axis < 3; axis++) current.imu[i + axis] *= current.accelSign;
  }
  const video = el.camera;
  current.videoWidth = video.videoWidth;
  current.videoHeight = video.videoHeight;
  const ratio = 360 / Math.min(video.videoWidth, video.videoHeight);
  const width = Math.round(video.videoWidth * ratio);
  const height = Math.round(video.videoHeight * ratio);
  // Pinhole approximation from the visloc-rs iPhone browser demo.
  const focal = current.focal35 / 43.27 * 1.25 * Math.max(width, height);
  const rig = {
    width, height, fx: focal, fy: focal, cx: (width - 1) / 2, cy: (height - 1) / 2,
    distortion: [0, 0, 0, 0], imuFromCamera: [0, 1, 0, 0, .02, .06, -.005],
    imuRateHz: Math.round(1000 * (current.imu.length / 7 - 1) /
      ((current.imu.at(-7) - current.imu[0]) / 1e6)),
    accelNoise: .0144, gyroNoise: .0072, accelBiasWalk: 2.1e-5, gyroBiasWalk: 5.1e-6,
    frameRateHz: 30
  };
  capture.width = el.image.width = width;
  capture.height = el.image.height = height;
  el.view.style.aspectRatio = width + ' / ' + height;
  el.view.style.maxWidth = 'min(100%, ' + (60 * width / height) + 'svh)';
  renderer.setSize(width, height, false);
  camera.fov = 2 * Math.atan(height / (2 * focal)) * 180 / Math.PI;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  clearTimeout(current.startTimeout);
  current.started = true;
  current.worker.postMessage({ type: 'start', rig });
  postImu(current, current.imu);
  current.imu = [];
  log('session', { rig, projection: camera.projectionMatrix.toArray(), timestampOffsetMs: -25, accelSign: current.accelSign });
  schedule(current);
}

function schedule(current) {
  if (el.camera.requestVideoFrameCallback) {
    current.videoCallback = el.camera.requestVideoFrameCallback((now, metadata) => frame(current, now, metadata));
  } else {
    current.raf = requestAnimationFrame(now => frame(current, now));
  }
}

function frame(current, now, metadata) {
  if (session !== current) return;
  if (!isPortrait()) {
    stop('端末を縦向きに戻し、試験を再開してください。');
    return;
  }
  if (current.waiting && now - current.frameSentAt > 1600) {
    stop('映像・センサーの同期待ちがタイムアウトしました。再開してください。');
    return;
  }
  if (el.camera.videoWidth !== current.videoWidth || el.camera.videoHeight !== current.videoHeight) {
    stop('映像解像度が変わりました。カメラを再開し、配置し直してください。');
    return;
  }
  schedule(current);
  const mediaTime = metadata?.mediaTime ?? el.camera.currentTime;
  if (current.waiting || el.camera.readyState < 2 || mediaTime === current.mediaTime) return;
  const timestamp = [metadata?.captureTime, metadata?.presentationTime, now]
    .find(value => Number.isFinite(value) && Math.abs(value - now) < 1000);
  const t = Math.round((timestamp - 25) * 1e6);
  if (t <= current.lastFrameTime) return;
  current.mediaTime = mediaTime;
  current.lastFrameTime = t;
  pixels.drawImage(el.camera, 0, 0, capture.width, capture.height);
  const rgba = pixels.getImageData(0, 0, capture.width, capture.height).data;
  const gray = new Uint8Array(rgba.length / 4);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = (77 * rgba[j] + 150 * rgba[j + 1] + 29 * rgba[j + 2]) >> 8;
  }
  current.waiting = true;
  current.frameSentAt = performance.now();
  current.worker.postMessage({ type: 'frame', t, gray: gray.buffer }, [gray.buffer]);
}

el.start.addEventListener('click', async () => {
  if (!isPortrait() || !navigator.mediaDevices?.getUserMedia || !window.DeviceMotionEvent) {
    status('縦向きのiPhone Safariで、HTTPSから開いてください。');
    return;
  }
  if (!el.focal.checkValidity() || !el.focal.value) {
    status('焦点距離は18〜45 mmで設定してください。');
    return;
  }
  records = new Array(limit);
  count = 0;
  el.save.disabled = true;
  el.start.disabled = el.focal.disabled = true;
  el.stop.disabled = false;
  status('カメラとセンサーの準備中です。');
  const current = session = { imu: [], lastImuTime: -Infinity, lastFrameTime: -Infinity, focal35: Number(el.focal.value) };
  try {
    if (DeviceMotionEvent.requestPermission && await DeviceMotionEvent.requestPermission() !== 'granted') {
      throw new Error('モーションセンサーの許可が必要です。');
    }
    if (session !== current) return;
    renderer ??= new THREE.WebGLRenderer({ canvas: el.overlay, alpha: true, antialias: true });
    current.worker = new Worker(new URL('./vio-worker.mjs', import.meta.url), { type: 'module' });
    current.worker.onerror = () => { if (session === current) stop('VIOワーカーを起動できませんでした。'); };
    current.worker.onmessage = ({ data }) => {
      if (session !== current) return;
      if (data.type === 'error') stop('VIOエラー。' + data.message);
      if (data.type === 'ready') {
        current.ready = true;
        beginIfReady(current);
      }
      if (data.type === 'pose') acceptPose(current, data);
    };
    current.worker.postMessage({ type: 'load' });
    current.motion = event => onMotion(current, event);
    window.addEventListener('devicemotion', current.motion);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: 'environment' },
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } }
    });
    if (session !== current) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    current.stream = stream;
    current.startTimeout = setTimeout(() => {
      stop('映像またはモーションデータを取得できません。Safariの権限と通信を確認してください。');
    }, 15000);
    el.camera.srcObject = stream;
    await el.camera.play();
    if (session === current) beginIfReady(current);
  } catch (error) {
    if (session === current) stop(String(error.message ?? error));
  }
});

el.stop.addEventListener('click', () => stop());
window.addEventListener('pagehide', () => { if (session) stop(); });
el.place.addEventListener('click', () => {
  const current = session;
  if (!current?.pose || performance.now() - current.poseAt > 350) return;
  applyPose(current.pose);
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const distance = Number(el.distance.value);
  anchor.copy(cameraWorldPosition).addScaledVector(forward, distance);
  current.placed = true;
  el.checkpoint.disabled = false;
  log('placement', { distance, tNs: current.pose.t, anchorWorld: anchor.toArray(), pose: current.pose.camera });
  renderPose(current, current.pose);
});
el.checkpoint.addEventListener('click', () => {
  if (!session?.pose || performance.now() - session.poseAt > 350) return;
  log('checkpoint', { tNs: session.pose.t, relativeCamera: camera.position.toArray() });
});
el.save.addEventListener('click', () => {
  const sorted = Array.from({ length: Math.min(limit, count) }, (_, i) => records[(Math.max(0, count - limit) + i) % limit]);
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: '0.10.9', frames: sorted })],
    { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'wallpipe-vio-' + Date.now() + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});
