import * as THREE from 'three';
import './shell.mjs?rev=recovery2';
const valveMode = document.body.dataset.model === 'valve';
const modelName = valveMode ? 'バルブ' : '配管';
const desktop = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
  !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const createModel = valveMode
  ? (await import('./valve-ar.mjs')).createValve
  : (await import('./pipes.mjs?rev=quality3')).createPipes;

const el = Object.fromEntries(['view','image','overlay','camera','status','start','stop','place',
  'distance','focal','timeOffset','checkpoint','save','diagnostics','app','stage','statusText','info','reset','collapse'].map(id => [id, document.getElementById(id)]));
const capture = document.createElement('canvas');
// A single matched source frame, retained until its VIO pose arrives.
const displayCapture = document.createElement('canvas');
const displayPixels = displayCapture.getContext('2d', { alpha:false });
const image = el.image.getContext('2d');
const pixels = capture.getContext('2d', { willReadFrequently: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, .025, 100);
const halfTurn = new THREE.Quaternion(1, 0, 0, 0);
const cameraWorldPosition = new THREE.Vector3();
const anchor = new THREE.Vector3();
const forward = new THREE.Vector3();
const screenCenter = new THREE.Vector3();
const origin = new THREE.Vector3();
const limit = 3600;
// Main-camera equivalents from the upstream iPhone screen-family profiles.
// Screen size is only a hint; the focal field remains editable.
function suggestedFocal() {
  if (!/iPhone|iPod/i.test(navigator.userAgent)) return 24;
  const w = Math.min(screen.width, screen.height), h = Math.max(screen.width, screen.height);
  const profiles = {'440x956@3':24,'402x874@3':24,'420x912@3':26,'430x932@3':24,
    '393x852@3':26,'428x926@3':26,'390x844@3':26,'375x812@3':26,
    '414x896@3':26,'414x896@2':26,'375x667@2':28};
  return profiles[w+'x'+h+'@'+devicePixelRatio] ?? 24;
}
el.focal.value = String(suggestedFocal());
const videoConstraints = { width:{ideal:1280}, height:{ideal:720}, frameRate:{ideal:30,max:30} };
async function acquireRearCamera(current) {
  const rear = () => navigator.mediaDevices.getUserMedia({audio:false,
    video:{...videoConstraints,facingMode:{ideal:'environment'}}});
  let stream = await rear();
  if (session !== current) return stream;
  // Avoid iOS virtual dual/triple/ultrawide cameras changing the projection
  // while we walk around the anchor. Labels become available after permission.
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    let devices = [];
    try { devices = await navigator.mediaDevices.enumerateDevices(); } catch {}
    if (session !== current) return stream;
    const main = devices.find(d => d.kind === 'videoinput' &&
      /^(Back Camera|背面カメラ|バックカメラ)$/i.test(d.label));
    const track = stream.getVideoTracks()[0];
    if (main && track && track.getSettings?.().deviceId !== main.deviceId && track.label !== main.label) {
      stream.getTracks().forEach(t => t.stop());
      try {
        stream = await navigator.mediaDevices.getUserMedia({audio:false,
          video:{...videoConstraints,deviceId:{exact:main.deviceId}}});
      } catch { if (session !== current) return stream; stream = await rear(); }
    }
  }
  return stream;
}
function orbitMeasurement(current) {
  if (!current.placed || !current.placementCamera) return null;
  const a = current.placementCamera.clone().sub(anchor);
  const b = cameraWorldPosition.clone().sub(anchor);
  const horizontal = Math.hypot(b.x,b.y);
  if (Math.hypot(a.x,a.y)<.02 || horizontal<.02) return null;
  return {angleDeg:Math.atan2(a.x*b.y-a.y*b.x,a.x*b.x+a.y*b.y)*180/Math.PI,
    radiusM:b.length(), displacementM:cameraWorldPosition.distanceTo(current.placementCamera)};
}
let renderer, session, records, count = 0, previewFrame = 0;
const model = createModel(scene, camera, el.overlay, () => {
  if (desktop) queuePreview();
  if (!session) return;
  el.place.disabled = !session.pose || !model.ready();
  renderPose(session, session.pose);
  updateShell();
});

function status(text) {
  if (el.info.textContent !== text) el.info.textContent = text;
}

function updateShell() {
  const placed = Boolean(session?.placed);
  const ready = Boolean(session?.pose && model.ready());
  if (desktop) return;
  el.app.dataset.phase = placed ? 'placed' : ready ? 'place' : session ? 'scanning' : 'idle';
  el.status.dataset.status = ready || !session ? 'ready' : 'loading';
  const label = placed ? modelName + 'を配置しました' :
    ready ? modelName + 'を配置できます' : session ? '空間を認識中' : 'カメラはオフです';
  if (el.statusText.textContent !== label) el.statusText.textContent = label;
  const panelLabel = placed && !valveMode ? 'バルブ・設定' : '設定と使い方';
  if (el.collapse.textContent !== panelLabel) el.collapse.textContent = panelLabel;
  el.stage.classList.toggle('running', Boolean(session));
  el.stage.classList.toggle('can-place', ready && !placed);
  el.start.hidden = Boolean(session);
  el.place.hidden = !ready || placed;
  el.reset.hidden = !placed;
  el.distance.disabled = placed;
}

function log(event, values = {}) {
  records[count++ % limit] = { event, atMs: performance.now(), ...values };
  el.save.disabled = false;
}

function isPortrait() {
  return ((screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360 === 0;
}

const diagnostics = current => ({
  camera: current.cameraState,
  track: current.stream?.getVideoTracks()[0]?.readyState ?? null,
  muted: current.stream?.getVideoTracks()[0]?.muted ?? null,
  videoReadyState: el.camera.readyState,
  size: [el.camera.videoWidth, el.camera.videoHeight],
  videoFrames: current.videoFrames,
  callbacks: current.callbacks,
  polledFrames: current.polledFrames,
  duplicates: current.duplicates,
  canvas: current.canvasState,
  luminance: current.luminance ?? null,
  imuEvents: current.imuEvents,
  imuSamples: current.imuSamples,
  wasm: current.wasm,
  worker: current.workerState,
  sent: current.sent,
  replies: current.replies,
  cameraClock: current.cameraClock ?? null,
  cameraMs: current.cameraMs ?? null,
  inputNs: Number.isFinite(current.lastFrameTime) ? current.lastFrameTime : null,
  imuNs: Number.isFinite(current.lastImuTime) ? current.lastImuTime : null,
  poseNs: current.poseNs ?? null,
  lens: current.lens ?? null,
  focal35: current.focal35,
  timeOffsetMs: current.timeOffsetMs,
  orbit: current.orbit ?? null
});

function showDiagnostics(current) {
  const d = diagnostics(current);
  const format = value => value == null ? '—' : String(value);
  el.diagnostics.textContent = [
    'カメラ ' + d.camera + ' / ' + format(d.track) + (d.muted ? ' / ミュート中' : '') +
      ' / readyState ' + d.videoReadyState + ' / ' + d.size.join('×'),
    '映像 ' + d.videoFrames + 'フレーム / 通知 ' + d.callbacks + ' / 代替取得 ' + d.polledFrames +
      ' / 同一画像 ' + d.duplicates + ' / Canvas ' + d.canvas,
    'IMU 有効 ' + d.imuSamples + ' / 受信 ' + d.imuEvents,
    'WASM ' + d.wasm + ' / ワーカー ' + d.worker + ' / 入力 ' + d.sent + ' / 応答 ' + d.replies,
    '映像時刻 ' + format(d.cameraMs?.toFixed(1)) + ' ms (' + format(d.cameraClock) +
      ') / 入力 ' + format(d.inputNs) + ' ns',
    'IMU ' + format(d.imuNs) + ' ns / 姿勢 ' + format(d.poseNs) + ' ns',
    'レンズ ' + format(d.lens) + ' / 焦点距離 ' + d.focal35 + ' mm / 時刻補正 ' + d.timeOffsetMs + ' ms',
    d.orbit ? '回り込み ' + d.orbit.angleDeg.toFixed(1) + '° / 推定移動 ' + d.orbit.displacementM.toFixed(2) + ' m / 推定距離 ' + d.orbit.radiusM.toFixed(2) + ' m' : '回り込み —'
  ].join('\n');
  return d;
}

function stopTracking(current, note) {
  current.worker?.terminate();
  current.worker = null;
  current.workerState = note;
  current.waiting = false;
  current.pose = null;
  current.placed = false;
  el.place.disabled = el.checkpoint.disabled = true;
  renderPose(current, null);
  status(note);
  updateShell();
  log('tracking-stopped', { diagnostics: showDiagnostics(current) });
}

function stop(note = '停止しました。') {
  const current = session;
  session = null;
  if (current) {
    clearInterval(current.diagnosticTimer);
    current.worker?.terminate();
    current.stream?.getTracks().forEach(track => track.stop());
    if (current.videoCallback) el.camera.cancelVideoFrameCallback(current.videoCallback);
    cancelAnimationFrame(current.raf);
    window.removeEventListener('devicemotion', current.motion);
    log('stop', { note, diagnostics: showDiagnostics(current) });
  }
  el.camera.srcObject = null;
  el.view.classList.remove('has-camera');
  el.image.hidden = el.overlay.hidden = true;
  renderer?.clear();
  model.display?.(false);
  el.start.disabled = el.focal.disabled = el.timeOffset.disabled = false;
  el.place.disabled = el.checkpoint.disabled = el.stop.disabled = true;
  status(note);
  updateShell();
}

function applyPose(pose) {
  const [w, x, y, z, tx, ty, tz] = pose.camera;
  cameraWorldPosition.set(tx, ty, tz);
  camera.quaternion.set(x, y, z, w).normalize().multiply(halfTurn);
}

function renderPose(current, pose) {
  const visible = Boolean(current.placed && pose && renderer);
  el.image.hidden = el.overlay.hidden = !visible;
  model.display?.(visible);
  if (!visible) return null;
  renderer.clear();
  applyPose(pose);
  camera.position.copy(cameraWorldPosition).sub(anchor);
  camera.updateMatrixWorld();
  model.animate(performance.now());
  renderer.render(scene, camera);
  if (screenCenter.copy(origin).applyMatrix4(camera.matrixWorldInverse).z >= 0) return null;
  return screenCenter.copy(origin).project(camera).toArray().slice(0, 2);
}

function acceptPose(current, result) {
  if (!current.waiting || result.t !== current.lastFrameTime) return;
  current.waiting = false;
  current.replies++;
  current.poseNs = result.t;
  current.workerState = result.status;
  image.drawImage(displayCapture, 0, 0);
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
  el.place.disabled = !tracked || !model.ready();
  el.checkpoint.disabled = !current.placed || !tracked;
  const center = renderPose(current, current.pose);
  current.orbit = tracked ? orbitMeasurement(current) : null;
  updateShell();
  if (tracked) {
    status(current.placed ? `追跡中。固定物と${modelName}の位置を比べてください。` :
      `追跡中。距離を選び、${modelName}を配置してください。`);
  } else if (restart || result.status === 'coast') {
    status('映像による追跡を喪失しました。周囲の模様をゆっくり映してください。');
  } else {
    status('初期化中。最初に端末を静止し、その後ゆっくり横へ動かしてください。');
  }
  log('frame', {
    tNs: result.t, state: result.status, camera: result.camera, resets: result.resets,
    processingMs: result.ms, captureToResultMs: current.poseAt - current.frameSentAt,
    connected: result.connected, centerNdc: center, orbit: current.orbit,
    relativeCamera: current.placed && tracked ? camera.position.toArray() : null
  });
}

function postImu(current, samples) {
  const payload = new Float64Array(samples);
  current.worker.postMessage({ type: 'imu', samples: payload.buffer }, [payload.buffer]);
}

function onMotion(current, event) {
  current.imuEvents++;
  if (!current.worker) return;
  const { accelerationIncludingGravity: a, rotationRate: g } = event;
  if (!a || !g || ![a.x, a.y, a.z, g.alpha, g.beta, g.gamma].every(Number.isFinite)) return;
  const now = performance.now();
  const raw = Math.abs(event.timeStamp - now) < 1000 ? event.timeStamp : now;
  if (current.lastMotionRaw !== undefined && raw <= current.lastMotionRaw) return;
  // Browser delivery jitter is not physical sensor motion. Follow the learned
  // sampling interval, but re-sync after a real gap/burst (upstream approach).
  let stamp = raw;
  if (current.lastMotionRaw !== undefined) {
    const gap = raw - current.lastMotionRaw;
    if (gap > 0 && gap < 200) current.motionPeriod += .02 * (gap-current.motionPeriod);
    const predicted = current.lastMotionStamp + current.motionPeriod;
    stamp = predicted + .1*(raw-predicted);
    if (Math.abs(stamp-raw)>40 || gap>200) stamp=raw;
    stamp = Math.max(stamp,current.lastMotionStamp+.25*current.motionPeriod);
  }
  current.lastMotionRaw=raw;
  current.lastMotionStamp=stamp;
  const t = Math.round(stamp * 1e6);
  if (t <= current.lastImuTime) return;
  current.lastImuTime = t;
  current.imuSamples++;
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
  if (current.started || !current.worker || !current.ready || !current.imuPermission || !current.videoWidth ||
      current.imu.length < 7 * 15 || (current.luminance?.max ?? 0) <= 8) return;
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
  const { width, height } = capture;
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
  try {
    renderer ??= new THREE.WebGLRenderer({ canvas: el.overlay, alpha: true, antialias: true });
    // Keep the estimator at 360 px short side; render geometry at 2x.
    renderer.setPixelRatio(1);
    renderer.setSize(width * 2, height * 2, false);
  } catch {
    stopTracking(current, 'WebGL描画を開始できません。カメラ映像は表示できます。');
    return;
  }
  camera.fov = 2 * Math.atan(height / (2 * focal)) * 180 / Math.PI;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  current.started = true;
  current.workerState = '推定器の開始を要求';
  current.worker.postMessage({ type: 'start', rig });
  postImu(current, current.imu);
  current.imu = [];
  log('session', { rig, projection: camera.projectionMatrix.toArray(), displaySize:[displayCapture.width,displayCapture.height], renderSize:[el.overlay.width,el.overlay.height], timestampOffsetMs: current.timeOffsetMs, accelSign: current.accelSign });
}

function schedule(current) {
  const video = el.camera;
  function onVideoFrame(now, metadata) {
    if (session !== current) return;
    current.videoCallback = video.requestVideoFrameCallback(onVideoFrame);
    current.callbacks++;
    current.lastCallbackAt = now;
    frame(current, now, metadata);
  }
  function poll(now) {
    if (session !== current) return;
    current.raf = requestAnimationFrame(poll);
    if (!isPortrait()) {
      stop('端末を縦向きに戻し、試験を再開してください。');
      return;
    }
    if (now - (current.lastCallbackAt ?? current.streamAt) >= 250 &&
        now - (current.lastPollAt ?? -Infinity) >= 33) {
      current.lastPollAt = now;
      frame(current, now);
    }
  }
  if (video.requestVideoFrameCallback) {
    current.videoCallback = video.requestVideoFrameCallback(onVideoFrame);
  }
  current.raf = requestAnimationFrame(poll);
}

function frame(current, now, metadata) {
  const video = el.camera;
  const mediaTime = metadata?.mediaTime ?? video.currentTime;
  if (video.readyState < 2 || !video.videoWidth) return;
  const presented = metadata?.presentedFrames;
  if (metadata && (Number.isFinite(presented) ? presented === current.presentedFrames :
      mediaTime === current.callbackMediaTime)) return;
  if (Number.isFinite(presented)) current.presentedFrames = presented;
  if (video.videoWidth !== current.videoWidth || video.videoHeight !== current.videoHeight) {
    if (current.started) {
      stopTracking(current, '映像解像度が変わりました。停止後に再開してください。');
      current.started = false;
    }
    current.videoWidth = video.videoWidth;
    current.videoHeight = video.videoHeight;
    const ratio = 360 / Math.min(video.videoWidth, video.videoHeight);
    capture.width = Math.round(video.videoWidth * ratio);
    capture.height = Math.round(video.videoHeight * ratio);
    // Bound full-colour copies to 720 px short side, never upscale camera pixels.
    const displayRatio = Math.min(1, 720 / Math.min(video.videoWidth, video.videoHeight), 1440 / Math.max(video.videoWidth, video.videoHeight));
    displayCapture.width = el.image.width = Math.max(1, Math.round(video.videoWidth * displayRatio));
    displayCapture.height = el.image.height = Math.max(1, Math.round(video.videoHeight * displayRatio));
    el.view.style.setProperty('--video-aspect', video.videoWidth / video.videoHeight);
    el.view.classList.add('has-camera');
  }
  if (metadata) {
    current.callbackMediaTime = mediaTime;
    current.videoFrames++;
    current.cameraStalled = false;
    current.lastVideoAt = now;
    current.cameraState = '映像更新中';
  }
  const [cameraClock, timestamp] = [
    ['captureTime', metadata?.captureTime], ['presentationTime', metadata?.presentationTime], [metadata ? 'callback' : 'poll', now]
  ].find(([, value]) => Number.isFinite(value) && Math.abs(value - now) < 1000 && value >= (current.cameraMs ?? -Infinity)) ??
    [metadata ? 'callback' : 'poll', now];

  if (current.waiting) return;
  const t = Math.round((timestamp + current.timeOffsetMs) * 1e6);
  if (metadata && !current.started && now - current.lastProbeAt < 350 && !current.ready) return;
  current.lastProbeAt = now;
  let rgba;
  try {
    pixels.clearRect(0, 0, capture.width, capture.height);
    displayPixels.drawImage(video, 0, 0, displayCapture.width, displayCapture.height);
    pixels.drawImage(displayCapture, 0, 0, capture.width, capture.height);
    rgba = pixels.getImageData(0, 0, capture.width, capture.height).data;
  } catch {
    current.canvasState = '転写または画素取得に失敗';
    current.luminance = null;
    current.pose = null;
    renderPose(current, null);
    el.place.disabled = el.checkpoint.disabled = true;
    return;
  }
  const gray = new Uint8Array(rgba.length / 4);
  let max = 0, alpha = 0;
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = (77 * rgba[j] + 150 * rgba[j + 1] + 29 * rgba[j + 2]) >> 8;
    max = Math.max(max, gray[i]);
    alpha = Math.max(alpha, rgba[j + 3]);
  }
  if (!metadata && current.lastGray?.length === gray.length &&
      gray.every((value, i) => value === current.lastGray[i])) {
    current.duplicates++;
    return;
  }
  current.lastGray = gray;
  current.cameraClock = cameraClock;
  current.cameraMs = timestamp;
  if (!metadata) {
    current.polledFrames++;
    current.videoFrames++;
    current.cameraStalled = false;
    current.lastVideoAt = now;
    current.cameraState = '映像更新中（代替取得）';
  }
  current.luminance = { max, alpha };
  current.canvasState = alpha === 0 ? '未転写（透明）' : '最大輝度 ' + max + '/255';
  if (alpha === 0 || max <= 8) {
    current.canvasState += ' / 黒画像の疑い';
    current.pose = null;
    renderPose(current, null);
    el.place.disabled = el.checkpoint.disabled = true;
    status('VIO入力が暗すぎます。直接映像とCanvas診断を比べてください。');
    return;
  }
  beginIfReady(current);
  if (!current.started || !current.worker || t <= current.lastFrameTime) return;
  current.lastFrameTime = t;
  current.sent++;
  current.workerState = 'フレーム応答待ち';
  current.waiting = true;
  current.frameSentAt = performance.now();
  const input = gray.slice().buffer;
  current.worker.postMessage({ type: 'frame', t, gray: input }, [input]);
}

el.start.addEventListener('click', async () => {
  if (!isPortrait() || !navigator.mediaDevices?.getUserMedia) {
    status('縦向きのiPhone Safariで、HTTPSから開いてください。');
    return;
  }
  if (!el.focal.checkValidity() || !el.focal.value) {
    status('焦点距離は18〜45 mmで設定してください。');
    return;
  }
  records = new Array(limit);
  count = 0;
  el.start.disabled = el.focal.disabled = el.timeOffset.disabled = true;
  el.stop.disabled = false;
  status('カメラの許可を確認中です。');
  const current = session = {
    imu: [], lastImuTime: -Infinity, lastFrameTime: -Infinity, lastProbeAt: -Infinity, motionPeriod: 16.67,
    focal35: Number(el.focal.value), timeOffsetMs: Number(el.timeOffset.value), cameraState: '許可待ち', videoFrames: 0,
    callbacks: 0, polledFrames: 0, duplicates: 0, canvasState: '未転写', imuEvents: 0, imuSamples: 0, wasm: '読み込み前',
    workerState: '起動前', sent: 0, replies: 0
  };
  const startedAt = performance.now();
  const motion = window.DeviceMotionEvent;
  // Request sensor permission during the click, but start the camera independently.
  let motionRequest = Promise.resolve('unavailable');
  try {
    if (motion?.requestPermission) motionRequest = motion.requestPermission();
    else if (motion) motionRequest = Promise.resolve('granted');
  } catch (error) {
    motionRequest = Promise.reject(error);
  }
  current.motion = event => onMotion(current, event);
  current.diagnosticTimer = setInterval(() => {
    const now = performance.now();
    if (current.stream && now - (current.lastVideoAt ?? current.streamAt) > 1800) {
      if (!current.cameraStalled) {
        current.cameraStalled = true;
        status('映像の更新を確認できません。停止して再開し、続く場合はSafariで直接開いてください。');
      }
      current.cameraState = current.videoFrames ? '映像の更新停止' : '初回映像フレーム待ち';
      current.pose = null;
      renderPose(current, null);
      el.place.disabled = el.checkpoint.disabled = true;
    }
    if (current.waiting && now - current.frameSentAt > 1600) {
      stopTracking(current, 'VIO応答停止。映像・IMUの時刻と受信状況を確認してください。');
    } else if (current.wasm === '読み込み中' && now - startedAt > 18000) {
      current.wasm = 'タイムアウト';
      stopTracking(current, 'WASMの初期化がタイムアウトしました。');
    } else if (current.worker && !current.started && current.videoFrames && now - startedAt > 8000 &&
      current.imuSamples < 15) {
      status('IMUの入力待ちです。モーションの許可と受信回数を確認してください。');
    }
    showDiagnostics(current);
  }, 350);
  updateShell();
  log('start', { diagnostics: showDiagnostics(current) });
  motionRequest.then(answer => {
    if (session !== current) return;
    if (answer !== 'granted') throw new Error('モーションセンサーの許可が必要です。');
    current.imuPermission = true;
    window.addEventListener('devicemotion', current.motion);
    current.worker = new Worker(new URL('./vio-worker.mjs?rev=recovery2', import.meta.url), { type: 'module' });
    current.wasm = '読み込み中';
    current.workerState = '起動中';
    current.worker.onerror = () => {
      if (session !== current) return;
      if (!current.ready) current.wasm = '失敗';
      stopTracking(current, 'VIOワーカーを起動できませんでした。');
    };
    current.worker.onmessage = ({ data }) => {
      if (session !== current || !current.worker) return;
      if (data.type === 'error') {
        if (!current.ready) current.wasm = '失敗';
        stopTracking(current, 'VIOエラー。' + data.message);
      } else if (data.type === 'ready') {
        current.wasm = '初期化済み';
        current.workerState = '推定器の入力待ち';
        current.ready = true;
        beginIfReady(current);
      } else if (data.type === 'pose') acceptPose(current, data);
    };
    current.worker.postMessage({ type: 'load' });
  }).catch(error => {
    if (session === current) stopTracking(current, String(error.message ?? error));
  });
  try {
    const stream = await acquireRearCamera(current);
    if (session !== current) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    current.stream = stream;
    current.lens = stream.getVideoTracks()[0]?.label || '背面（種類不明）';
    current.streamAt = performance.now();
    current.cameraState = '取得済み・再生待ち';
    el.camera.srcObject = stream;
    schedule(current);
    await el.camera.play();
    if (session === current && current.worker && !current.videoFrames) {
      status('再生開始。映像フレームとVIOの入力を待っています。');
    }
  } catch (error) {
    if (session === current) {
      current.cameraState = '取得・再生失敗';
      stop('カメラエラー。' + String(error.message ?? error));
    }
  }
});

el.stop.addEventListener('click', () => stop());
window.addEventListener('pagehide', () => { if (session) stop(); });
el.place.addEventListener('click', () => {
  const current = session;
  if (!current?.pose || performance.now() - current.poseAt > 350) return;
  applyPose(current.pose);
  forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  if (!model.ready() || !model.orient(forward)) {
    status(valveMode ? '端末を正面に向けてから配置してください。' : '端末を壁の方向へ向けてから配置してください。');
    return;
  }
  const distance = Number(el.distance.value);
  anchor.copy(cameraWorldPosition).addScaledVector(forward, distance);
  current.placementCamera = cameraWorldPosition.clone();
  current.orbit = null;
  current.placed = true;
  updateShell();
  el.checkpoint.disabled = false;
  log('placement', { distance, tNs: current.pose.t, anchorWorld: anchor.toArray(), pose: current.pose.camera });
  renderPose(current, current.pose);
});
el.reset.addEventListener('click', () => {
  if (!session) return;
  session.placed = false;
  session.orbit = null;
  el.checkpoint.disabled = true;
  renderPose(session, null);
  updateShell();
});
el.checkpoint.addEventListener('click', () => {
  if (!session?.pose || performance.now() - session.poseAt > 350) return;
  log('checkpoint', { tNs: session.pose.t, relativeCamera: camera.position.toArray() });
});
el.save.addEventListener('click', () => {
  const sorted = Array.from({ length: Math.min(limit, count) }, (_, i) => records[(Math.max(0, count - limit) + i) % limit]);
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: '0.10.12-quality3', diagnostics: session ? diagnostics(session) : null, frames: sorted })],
    { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'wallpipe-vio-' + Date.now() + '.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

function queuePreview() {
  if (!renderer || previewFrame) return;
  previewFrame = requestAnimationFrame(now => {
    previewFrame = 0;
    model.animate(now);
    renderer.render(scene, camera);
    if (!valveMode && model.ready()) queuePreview();
  });
}

async function startPreview() {
  el.start.hidden = true;
  document.getElementById('trackingSettings').hidden = true;
  document.getElementById('diagnostics').closest('details').hidden = true;
  try {
    const {OrbitControls} = await import('three/addons/controls/OrbitControls.js');
    renderer = new THREE.WebGLRenderer({canvas: el.overlay, antialias: true});
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    scene.background = new THREE.Color('#e1e7e3');
    el.overlay.hidden = false;
    camera.up.set(0, 0, 1);
    const controls = new OrbitControls(camera, el.overlay);
    controls.enablePan = false;
    controls.addEventListener('change', queuePreview);
    model.orient(new THREE.Vector3(0, -1, 0));
    model.display?.(true);
    function resize() {
      camera.aspect = innerWidth / Math.max(1, innerHeight);
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight, false);
      queuePreview();
    }
    const distance = (valveMode ? 1 : 3.4) * Math.max(1, .9 / (innerWidth / innerHeight));
    camera.position.set(distance * .15, distance, distance * .16);
    controls.update();
    addEventListener('resize', resize);
    resize();
    el.app.dataset.phase = 'placed';
    el.app.dataset.preview = 'true';
    el.statusText.textContent = '3Dプレビュー';
    if (!valveMode) el.collapse.textContent = 'バルブ・設定';
    status('ドラッグで回転し、ホイールやピンチで拡大縮小できます。');
  } catch {
    el.app.dataset.phase = 'error';
    el.status.dataset.status = 'error';
    el.statusText.textContent = '3D表示を利用できません';
    status('WebGLを使えるブラウザで開いてください。');
  }
}

if (desktop) startPreview();
