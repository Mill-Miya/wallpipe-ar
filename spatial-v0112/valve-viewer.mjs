import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { applyValveOpening, loadValveModel } from '../js/valve-assets.js?rev=quality1';

const descriptions = {
  ball: ['Ball valve', '球状の弁体を回転させて流路を開閉します。'],
  gate: ['Gate valve', '弁体を上下させて流路を開閉します。'],
  butterfly: ['Butterfly valve', '流路内で円板を回転させ、流れを開閉・調整します。'],
  control: ['Control valve', '弁の開度を変えて流量や圧力を調整します。']
};
const canvas = document.getElementById('model');
const stage = document.getElementById('stage');
const status = document.getElementById('viewerStatus');
const reset = document.getElementById('resetView');
const buttons = [...document.querySelectorAll('[data-kind]')];

function init() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  } catch {
    status.textContent = 'WebGLを利用できないため、3Dモデルを表示できません。';
    buttons.forEach(button => { button.disabled = true; });
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e4ece7');
  const camera = new THREE.PerspectiveCamera(39, 1, .01, 20);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  scene.add(new THREE.HemisphereLight(0xf5f7f5, 0x8d9b98, 2.4));
  const key = new THREE.DirectionalLight(0xffffff, 2);
  key.position.set(2, -1, 3);
  const fill = new THREE.DirectionalLight(0xf5f6ea, .95);
  fill.position.set(-2, 1, 1);
  scene.add(key, fill);

  const direction = new THREE.Vector3(.52, -.70, .51).normalize();
  const offset = new THREE.Vector3();
  const spherical = new THREE.Spherical();
  const zToY = new THREE.Quaternion().setFromUnitVectors(camera.up, new THREE.Vector3(0, 1, 0));
  const yToZ = zToY.clone().invert();
  let model, revision = 0, radius = .15, queued = false;

  function queueRender() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      renderer.render(scene, camera);
    });
  }
  controls.addEventListener('change', queueRender);

  function resetView() {
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const halfAngle = Math.min(fov / 2, Math.atan(Math.tan(fov / 2) * camera.aspect));
    const distance = radius / Math.sin(halfAngle) * 1.14;
    controls.minDistance = radius * 1.1;
    controls.maxDistance = distance * 2.5;
    camera.position.copy(controls.target).addScaledVector(direction, distance);
    controls.update();
    queueRender();
  }

  function dispose(instance) {
    instance.root.removeFromParent();
    instance.root.traverse(node => {
      if (!node.isMesh) return;
      node.geometry.dispose();
      [node.material].flat().forEach(material => material.dispose());
    });
  }

  async function select(button) {
    const choice = ++revision;
    const type = button.dataset.kind;
    status.textContent = 'モデルを読み込み中…';
    try {
      const next = await loadValveModel(type);
      if (choice !== revision) { dispose(next); return; }
      applyValveOpening({ ...next, type }, 1);
      if (model) dispose(model);
      model = next;
      scene.add(model.root);
      const bounds = new THREE.Box3().setFromObject(model.root).getBoundingSphere(new THREE.Sphere());
      radius = bounds.radius;
      controls.target.copy(bounds.center);
      resetView();
      reset.disabled = false;
      buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      const name = button.textContent;
      document.getElementById('modelName').textContent = name;
      document.getElementById('detailName').textContent = name;
      const [english, description] = descriptions[type];
      document.getElementById('english').textContent = english;
      document.getElementById('description').textContent = description;
      status.textContent = name + 'を表示中';
    } catch (error) {
      if (choice !== revision) return;
      status.textContent = 'モデルを読み込めませんでした。バルブを選び直してください。';
      console.error(error);
    }
  }

  reset.addEventListener('click', resetView);
  canvas.addEventListener('keydown', event => {
    if (!model || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '+', '=', '-', 'Home'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') { resetView(); return; }
    spherical.setFromVector3(offset.copy(camera.position).sub(controls.target).applyQuaternion(zToY));
    if (event.key === 'ArrowLeft') spherical.theta += .12;
    if (event.key === 'ArrowRight') spherical.theta -= .12;
    if (event.key === 'ArrowUp') spherical.phi -= .12;
    if (event.key === 'ArrowDown') spherical.phi += .12;
    if (event.key === '+' || event.key === '=') spherical.radius /= 1.12;
    if (event.key === '-') spherical.radius *= 1.12;
    spherical.makeSafe();
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, controls.minDistance, controls.maxDistance);
    camera.position.copy(offset.setFromSpherical(spherical).applyQuaternion(yToZ)).add(controls.target);
    controls.update();
  });
  canvas.addEventListener('webglcontextlost', () => {
    status.textContent = '3D描画が中断しました。ページを再読み込みしてください。';
    buttons.forEach(button => { button.disabled = true; });
    reset.disabled = true;
  });
  buttons.forEach(button => button.addEventListener('click', () => select(button)));
  function resize() {
    camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    queueRender();
  }
  new ResizeObserver(resize).observe(stage);
  resize();
  select(buttons[0]);
}
init();
