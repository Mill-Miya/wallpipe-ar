import * as THREE from 'three';
import {createPipeAssembly} from '../js/pipe-assets.js';
import {loadValveModel, applyValveOpening} from '../js/valve-assets.js';

const {WallPipeEngine: Engine, WallPipeValvePlacement: Mount,
  WallPipePipeLayout: Layout, WallPipeFlowVisuals: Flow} = window;

export function createPipes(scene, camera, canvas, redraw) {
  const model = new THREE.Group();
  const scale = document.getElementById('pipeScale');
  const desktop = !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (desktop) scale.value = '1';
  function applyScale() {
    model.scale.setScalar(Number(scale.value));
    model.updateMatrixWorld(true);
    redraw();
  }
  model.scale.setScalar(Number(scale.value));
  scale.addEventListener('change', applyScale);
  scene.add(model, new THREE.HemisphereLight(0xf3fffc, 0x49605f, 2.2));
  const light = new THREE.DirectionalLight(0xffffff, 1.5);
  light.position.set(1, -2, 3);
  scene.add(light);
  const typeButtons = [...document.querySelectorAll('[data-mode]')];
  const select = document.getElementById('valve');
  const opening = document.getElementById('opening');
  const toggle = document.getElementById('toggle');
  const flowStatus = document.getElementById('flow');
  const assetStatus = document.getElementById('assets');
  const controls = document.getElementById('valves');
  const ray = new THREE.Raycaster();
  const up = new THREE.Vector3(0, 0, 1);
  const front = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const side = new THREE.Vector3();
  let assembly, revision = 0, displayed = false, pointerStart, mode = 'water';
  const point = (n, z = .06) => new THREE.Vector3(n.x * .00265, -n.y * .00265, z);

  function updateControls() {
    if (!assembly) return;
    const {network, openings, flow, valves} = assembly;
    const selected = Number(select.value);
    opening.value = Math.round(openings[selected] * 100);
    document.getElementById('openingOut').textContent = opening.value + '%';
    toggle.textContent = openings[selected] > .5 ? '選択したバルブを閉める' : '選択したバルブを開く';
    const summary = Engine.solveFlow(network, openings);
    flow.sync(summary);
    flowStatus.textContent = '通水系統 ' + summary.active + ' / ' + network.terminals.length;
    valves.forEach((valve, i) => applyValveOpening(valve, openings[i]));
  }

  function dispose(root, pipeMaterials, valves, flow) {
    flow?.dispose();
    pipeMaterials.forEach(material => material.dispose());
    valves.forEach(({root}) => root.traverse(node => {
      if (node.isMesh) {
        node.geometry.dispose();
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        materials.forEach(material => material.dispose());
      }
    }));
    root.removeFromParent();
  }

  function load() {
    const version = ++revision;
    const selectedMode = mode;
    assetStatus.textContent = '配管とバルブの3Dモデルを読み込み中…';
    const network = Engine.makeNetwork({mode: selectedMode, surface: 'wall', seed: 12345});
    const layout = Layout.plan(network);
    const openings = network.valves.map(() => 1);
    const root = new THREE.Group();
    let pipeMaterials = [], valves = [];
    Promise.allSettled([
      createPipeAssembly(network, {mode: selectedMode, layout}),
      ...openings.map((_, i) => loadValveModel(Mount.mounting(network, i).type))
    ]).then(results => {
      const [pipes, ...parts] = results;
      if (pipes.status === 'fulfilled') pipeMaterials = pipes.value.materials;
      valves = parts.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      if (version !== revision || results.some(result => result.status === 'rejected')) {
        dispose(root, pipeMaterials, valves);
        if (version === revision) assetStatus.textContent = '3Dモデルを取得できませんでした。再読み込みを押してください。';
        return;
      }
      root.add(pipes.value.root);
      valves.forEach((valve, i) => {
        const fit = Mount.mounting(network, i);
        const mount = new THREE.Group();
        valve.type = fit.type;
        mount.userData.valve = i;
        mount.position.set(fit.x, fit.y, fit.z);
        mount.rotation.z = fit.rotationZ;
        mount.scale.set(fit.radialScale, fit.axialScale, fit.radialScale);
        mount.add(valve.root);
        root.add(mount);
      });
      const flow = Flow.create({THREE, network, parent: root, point, mode: selectedMode,
        baseColor: {water:0x48bfff, air:0x78cddd, plant:0xe6b677}[selectedMode],
        baseline: Engine.solveFlow(network, openings).terminalFlows, layout});
      if (assembly) dispose(assembly.root, assembly.pipeMaterials, assembly.valves, assembly.flow);
      assembly = {root, pipeMaterials, valves, flow, network, openings};
      model.add(root);
      select.replaceChildren(...valves.map((_, i) => new Option('V-' + String(i + 1).padStart(2, '0'), i)));
      assetStatus.textContent = '3Dモデル準備済み';
      updateControls();
      redraw();
    }).catch(error => {
      dispose(root, pipeMaterials, valves);
      if (version === revision) assetStatus.textContent = 'モデル組み立てエラー。再読み込みを押してください。';
      console.error(error);
    });
  }

  function setOpening(value) {
    if (!assembly || !displayed) return;
    assembly.openings[Number(select.value)] = value;
    updateControls();
    redraw();
  }
  typeButtons.forEach(button => button.addEventListener('click', () => {
    if (mode === button.dataset.mode) return;
    mode = button.dataset.mode;
    typeButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    load();
  }));
  document.getElementById('reloadAssets').addEventListener('click', load);
  select.addEventListener('change', updateControls);
  opening.addEventListener('input', () => setOpening(Number(opening.value) / 100));
  toggle.addEventListener('click', () => setOpening(Number(opening.value) > 50 ? 0 : 1));
  canvas.addEventListener('pointerdown', event => { pointerStart = [event.pointerId, event.clientX, event.clientY]; });
  canvas.addEventListener('pointercancel', () => { pointerStart = null; });
  canvas.addEventListener('pointerup', event => {
    const start = pointerStart;
    pointerStart = null;
    if (!displayed || !assembly || !start || start[0] !== event.pointerId ||
        Math.hypot(event.clientX - start[1], event.clientY - start[2]) > 8) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera({x: 2 * (event.clientX - rect.left) / rect.width - 1,
      y: 1 - 2 * (event.clientY - rect.top) / rect.height}, camera);
    const meshes = assembly.valves.flatMap(valve => valve.root.children);
    const hit = ray.intersectObjects(meshes, true)[0];
    let object = hit?.object;
    while (object && object.userData.valve === undefined) object = object.parent;
    if (!object) return;
    select.value = object.userData.valve;
    setOpening(assembly.openings[object.userData.valve] > .5 ? 0 : 1);
  });

  load();
  return {
    ready: () => Boolean(assembly),
    display(visible) {
      displayed = visible;
      controls.disabled = !visible;
    },
    orient(viewDirection) {
      front.copy(viewDirection).negate();
      front.z = 0;
      if (front.lengthSq() < .04) return false;
      front.normalize();
      side.crossVectors(up, front);
      model.quaternion.setFromRotationMatrix(basis.makeBasis(side, up, front));
      return true;
    },
    animate: now => assembly?.flow.animate(now)
  };
}
