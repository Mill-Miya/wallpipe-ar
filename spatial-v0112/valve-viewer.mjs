/* Renderer and input controls from the approved valve viewer prototype. */
function init() {
  const info = {
    ball: [
      '01',
      'ボール弁',
      'BALL VALVE',
      '球状の弁体を回転させ、流路を開閉する。主に流体の遮断に用いられる。',
    ],
    gate: [
      '02',
      '仕切弁',
      'GATE VALVE',
      '弁体を流路に対して上下させ、開閉する。全開・全閉で用いられることが多い。',
    ],
    butterfly: [
      '03',
      'バタフライ弁',
      'BUTTERFLY VALVE',
      '円板状の弁体を回転させ、流路を開閉・調整する。比較的コンパクトな構造を持つ。',
    ],
    control: [
      '04',
      '調節弁',
      'CONTROL VALVE',
      '弁の開度を調整し、流量や圧力などを制御する。ここでは手輪付きの教育模型を表示する。',
    ],
  };
  const canvas = document.getElementById('model'),
    stage = document.getElementById('stage'),
    err = document.getElementById('error'),
    status = document.getElementById('viewerStatus');
  const resetButton = document.getElementById('resetView');
  const buttons = [...document.querySelectorAll('[data-kind]')];
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  const ctx = gl ? null : canvas.getContext('2d');
  if (!gl && !ctx) throw new Error('描画コンテキストを取得できません。');
  canvas.dataset.renderer = gl ? 'webgl' : 'canvas2d';
  const vs = `attribute vec3 aPosition;attribute vec3 aNormal;uniform mat4 uVP;uniform vec3 uCenter;uniform float uScale;varying vec3 vP;varying vec3 vN;void main(){vP=(aPosition-uCenter)*uScale;vN=aNormal;gl_Position=uVP*vec4(vP,1.0);}`;
  const fs = `precision mediump float;uniform vec3 uColor;uniform vec3 uEye;varying vec3 vP;varying vec3 vN;void main(){vec3 n=normalize(vN);if(!gl_FrontFacing)n=-n;vec3 l=normalize(vec3(0.45,-0.65,1.0));vec3 f=normalize(vec3(-0.85,0.35,0.55));vec3 v=normalize(uEye-vP);float d=max(dot(n,l),0.0);float d2=max(dot(n,f),0.0);float spec=pow(max(dot(n,normalize(l+v)),0.0),30.0);vec3 c=uColor*(0.62+0.43*d+0.18*d2)+vec3(0.18)*spec;gl_FragColor=vec4(clamp(c,0.0,1.0),1.0);}`;
  function shader(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(s));
    return s;
  }
  let pr;
  const loc = {};
  if (gl) {
    try {
      pr = gl.createProgram();
      gl.attachShader(pr, shader(gl.VERTEX_SHADER, vs));
      gl.attachShader(pr, shader(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(pr));
    } catch (e) {
      err.hidden = false;
      status.textContent = '描画初期化に失敗しました。';
      console.error(e);
      return;
    }
    gl.useProgram(pr);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    for (const key of ['aPosition', 'aNormal'])
      loc[key] = gl.getAttribLocation(pr, key);
    for (const key of ['uVP', 'uCenter', 'uScale', 'uColor', 'uEye'])
      loc[key] = gl.getUniformLocation(pr, key);
  }
  function buffer(s) {
    const bin = atob(s);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a.buffer;
  }
  const models = {},
    buffers = {};
  function buildBuffers(m) {
    return m.parts.map((p) => {
      if (!gl)
        return {
          vertices: new Float32Array(buffer(p.vertices)),
          indices: new Uint16Array(buffer(p.indices)),
          color: p.color,
        };
      const v = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, v);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array(buffer(p.vertices)),
        gl.STATIC_DRAW,
      );
      const ix = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ix);
      gl.bufferData(
        gl.ELEMENT_ARRAY_BUFFER,
        new Uint16Array(buffer(p.indices)),
        gl.STATIC_DRAW,
      );
      return { v, ix, count: p.count, color: p.color };
    });
  }
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (a) => {
    const n = Math.hypot(...a);
    return a.map((x) => x / n);
  };
  function look(eye) {
    const z = norm(eye),
      x = norm(cross([0, 0, 1], z)),
      y = cross(z, x);
    return [
      x[0],
      y[0],
      z[0],
      0,
      x[1],
      y[1],
      z[1],
      0,
      x[2],
      y[2],
      z[2],
      0,
      -dot(x, eye),
      -dot(y, eye),
      -dot(z, eye),
      1,
    ];
  }
  function persp(fov, a, n, f) {
    const t = 1 / Math.tan(fov / 2);
    return [
      t / a,
      0,
      0,
      0,
      0,
      t,
      0,
      0,
      0,
      0,
      (f + n) / (n - f),
      -1,
      0,
      0,
      (2 * f * n) / (n - f),
      0,
    ];
  }
  function mul(a, b) {
    const out = new Float32Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++)
        for (let k = 0; k < 4; k++)
          out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    return out;
  }
  let kind = 'ball',
    yaw = -0.62,
    pitch = 0.4,
    zoom = 1,
    raf = 0;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function render() {
    raf = 0;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h || !models[kind]) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(w * dpr),
      H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    const a = w / h;
    const d = (3.4 * Math.max(1, 1 / a)) / zoom;
    const eye = [
      d * Math.cos(pitch) * Math.cos(yaw),
      d * Math.cos(pitch) * Math.sin(yaw),
      d * Math.sin(pitch),
    ];
    if (!gl) {
      render2d(W, H, eye);
      return;
    }
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(
      loc.uVP,
      false,
      mul(persp((42 * Math.PI) / 180, a, 0.035, 100), look(eye)),
    );
    gl.uniform3fv(loc.uEye, eye);
    gl.uniform3fv(loc.uCenter, models[kind].center);
    gl.uniform1f(loc.uScale, 1 / models[kind].radius);
    for (const p of buffers[kind]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, p.v);
      gl.enableVertexAttribArray(loc.aPosition);
      gl.vertexAttribPointer(loc.aPosition, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(loc.aNormal);
      gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 24, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.ix);
      gl.uniform3fv(loc.uColor, p.color);
      gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_SHORT, 0);
    }
  }
  function render2d(W, H, eye) {
    // Software depth buffer for browsers that cannot create a WebGL context.
    // Limit raster size to avoid high-DPI CPU overload; the visible canvas stays responsive.
    const rasterScale = Math.min(1, 760 / Math.max(W, H));
    const w = Math.max(1, Math.round(W * rasterScale)),
      h = Math.max(1, Math.round(H * rasterScale));
    const target = document.createElement('canvas');
    target.width = w;
    target.height = h;
    const tc = target.getContext('2d');
    const image = tc.createImageData(w, h),
      out = image.data;
    const depth = new Float32Array(w * h);
    depth.fill(-Infinity);
    const z = norm(eye),
      x = norm(cross([0, 0, 1], z)),
      y = cross(z, x),
      f = h / (2 * Math.tan((21 * Math.PI) / 180));
    const m = models[kind],
      scale = 1 / m.radius;
    const l = norm([0.45, -0.65, 1]),
      fill = norm([-0.85, 0.35, 0.55]);
    for (const p of buffers[kind]) {
      const v = p.vertices,
        screen = [],
        world = [];
      for (let i = 0; i < v.length; i += 6) {
        const pt = [
          (v[i] - m.center[0]) * scale,
          (v[i + 1] - m.center[1]) * scale,
          (v[i + 2] - m.center[2]) * scale,
        ];
        const rel = sub(pt, eye),
          d = -dot(rel, z);
        world.push(pt);
        screen.push([
          w / 2 + (f * dot(rel, x)) / d,
          h / 2 - (f * dot(rel, y)) / d,
          d,
        ]);
      }
      for (let i = 0; i < p.indices.length; i += 3) {
        const ids = [p.indices[i], p.indices[i + 1], p.indices[i + 2]],
          a = screen[ids[0]],
          b = screen[ids[1]],
          c = screen[ids[2]];
        if (Math.min(a[2], b[2], c[2]) <= 0.035) continue;
        const p0 = world[ids[0]],
          p1 = world[ids[1]],
          p2 = world[ids[2]],
          raw = cross(sub(p1, p0), sub(p2, p0));
        if (Math.hypot(...raw) < 1e-12) continue;
        const face = norm(raw),
          sign = dot(face, sub(eye, p0)) < 0 ? -1 : 1;
        const den =
          (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
        if (Math.abs(den) < 1e-9) continue;
        const xmin = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
          xmax = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0]))),
          ymin = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
          ymax = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
        const ni = ids.map((id) => id * 6 + 3);
        for (let py = ymin; py <= ymax; py++)
          for (let px = xmin; px <= xmax; px++) {
            const sx = px + 0.5,
              sy = py + 0.5;
            const u =
              ((b[1] - c[1]) * (sx - c[0]) + (c[0] - b[0]) * (sy - c[1])) / den;
            const q =
              ((c[1] - a[1]) * (sx - c[0]) + (a[0] - c[0]) * (sy - c[1])) / den;
            const r = 1 - u - q;
            if (u < -0.00001 || q < -0.00001 || r < -0.00001) continue;
            const da = u / a[2],
              db = q / b[2],
              dc = r / c[2],
              iz = da + db + dc,
              idx = py * w + px;
            if (iz <= depth[idx]) continue;
            depth[idx] = iz;
            const nx = da * v[ni[0]] + db * v[ni[1]] + dc * v[ni[2]],
              ny = da * v[ni[0] + 1] + db * v[ni[1] + 1] + dc * v[ni[2] + 1],
              nz = da * v[ni[0] + 2] + db * v[ni[1] + 2] + dc * v[ni[2] + 2];
            const inv = sign / Math.max(1e-12, Math.hypot(nx, ny, nz));
            const dl = Math.max(0, (nx * l[0] + ny * l[1] + nz * l[2]) * inv),
              df = Math.max(
                0,
                (nx * fill[0] + ny * fill[1] + nz * fill[2]) * inv,
              );
            const lum = 0.62 + 0.43 * dl + 0.18 * df;
            const o = idx * 4;
            out[o] = p.color[0] * lum * 255;
            out[o + 1] = p.color[1] * lum * 255;
            out[o + 2] = p.color[2] * lum * 255;
            out[o + 3] = 255;
          }
      }
    }
    tc.putImageData(image, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.drawImage(target, 0, 0, W, H);
  }
  function queue() {
    if (!raf) raf = requestAnimationFrame(render);
  }
  function reset() {
    yaw = -0.62;
    pitch = 0.4;
    zoom = 1;
    queue();
  }
  let revision = 0;
  async function select(k) {
    const request = ++revision;
    status.textContent = 'モデルを読み込み中…';
    try {
      if (!models[k]) {
        const response = await fetch(
          new URL('./valve-data/' + k + '.json', import.meta.url),
        );
        if (!response.ok) throw new Error('モデルの取得に失敗しました。');
        const data = await response.json();
        if (request !== revision) return;
        buffers[k] = buildBuffers(data);
        models[k] = data;
      }
    } catch (error) {
      if (request === revision)
        status.textContent =
          'モデルを読み込めませんでした。バルブを選び直してください。';
      return;
    }
    kind = k;
    resetButton.disabled = false;
    const [, ja, en, d] = info[k];
    for (const btn of document.querySelectorAll('[data-kind]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.kind === k));
    document.getElementById('english').textContent = en;
    document.getElementById('modelName').textContent = ja;
    document.getElementById('detailName').textContent = ja;
    document.getElementById('description').textContent = d;
    status.textContent = ja + 'を表示中' + (gl ? '' : '（簡易描画）');
    reset();
  }
  const touches = new Map();
  function gap() {
    const a = [...touches.values()];
    return a.length >= 2 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0;
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!touches.has(e.pointerId)) return;
    const before = touches.get(e.pointerId),
      g = gap();
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (touches.size === 1) {
      yaw -= (e.clientX - before[0]) * 0.009;
      pitch = clamp(pitch + (e.clientY - before[1]) * 0.009, -1.553, 1.553);
    } else if (touches.size === 2 && g > 4) {
      zoom = clamp((zoom * gap()) / g, 0.55, 2.5);
    }
    queue();
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(event, (e) => touches.delete(e.pointerId));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom = clamp(zoom * Math.exp(-e.deltaY * 0.0015), 0.55, 2.5);
      queue();
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowLeft':
        yaw += 0.12;
        break;
      case 'ArrowRight':
        yaw -= 0.12;
        break;
      case 'ArrowUp':
        pitch = clamp(pitch + 0.12, -1.553, 1.553);
        break;
      case 'ArrowDown':
        pitch = clamp(pitch - 0.12, -1.553, 1.553);
        break;
      case '+':
      case '=':
        zoom = clamp(zoom * 1.12, 0.55, 2.5);
        break;
      case '-':
        zoom = clamp(zoom / 1.12, 0.55, 2.5);
        break;
      case 'Home':
        reset();
        break;
      default:
        return;
    }
    e.preventDefault();
    queue();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    err.hidden = false;
    err.textContent = '3D描画が中断しました。ページを再読み込みしてください。';
  });
  buttons.forEach((b) =>
    b.addEventListener('click', () => select(b.dataset.kind)),
  );
  document.getElementById('resetView').addEventListener('click', reset);
  new ResizeObserver(queue).observe(stage);
  select('ball');
}
try {
  init();
} catch (error) {
  document.getElementById('error').hidden = false;
  document.getElementById('viewerStatus').textContent =
    '描画初期化に失敗しました。';
  console.error(error);
}
