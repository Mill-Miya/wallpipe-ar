import * as THREE from 'three';
import { valveFragment } from './valve-shader.mjs';

const vertexShader = `
  uniform float radius;
  varying vec3 vP;
  varying vec3 vN;
  void main() {
    vP = position / radius;
    vN = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function decode(encoded, ArrayType) {
  return new ArrayType(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
}

export function createValve(scene, camera, canvas, redraw) {
  const kind = document.getElementById('valveKind');
  const size = document.getElementById('valveScale');
  const status = document.getElementById('assets');
  const assembly = new THREE.Group();
  const up = new THREE.Vector3(0, 0, 1);
  const front = new THREE.Vector3();
  const right = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const eye = new THREE.Vector3();
  const cache = new Map();
  scene.add(assembly);
  let revision = 0;
  let selected;

  function loadData(type) {
    if (!cache.has(type)) {
      const pending = fetch(new URL('./valve-data/' + type + '.json', import.meta.url))
        .then(response => {
          if (!response.ok) throw new Error('Model data unavailable');
          return response.json();
        }).catch(error => {
          cache.delete(type);
          throw error;
        });
      cache.set(type, pending);
    }
    return cache.get(type);
  }

  async function select() {
    const request = ++revision;
    status.textContent = 'バルブを読み込み中…';
    try {
      const model = await loadData(kind.value);
      if (request !== revision) return;
      const meshes = model.parts.map(part => {
        const geometry = new THREE.BufferGeometry();
        const interleaved = new THREE.InterleavedBuffer(decode(part.vertices, Float32Array), 6);
        for (let i = 0; i < interleaved.array.length; i += 6) {
          for (let axis = 0; axis < 3; axis++) interleaved.array[i + axis] -= model.center[axis];
        }
        geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(interleaved, 3, 0));
        geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(interleaved, 3, 3));
        geometry.setIndex(new THREE.BufferAttribute(decode(part.indices, Uint16Array), 1));
        const material = new THREE.ShaderMaterial({
          vertexShader,
          fragmentShader: valveFragment,
          side: THREE.DoubleSide,
          uniforms: {
            radius: {value: model.radius},
            uEye: {value: eye},
            uColor: {value: new THREE.Vector3(...part.color)}
          }
        });
        return new THREE.Mesh(geometry, material);
      });
      for (const mesh of [...assembly.children]) {
        assembly.remove(mesh);
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
      assembly.add(...meshes);
      selected = model;
      status.textContent = kind.selectedOptions[0].textContent + 'の準備ができました';
      redraw();
    } catch {
      if (request === revision) status.textContent = 'バルブを読み込めませんでした。選び直してください。';
    }
  }

  kind.addEventListener('change', select);
  size.addEventListener('change', () => {
    assembly.scale.setScalar(Number(size.value));
    redraw();
  });
  select();
  return {
    ready: () => Boolean(selected),
    orient(viewDirection) {
      front.copy(viewDirection).negate();
      front.z = 0;
      if (front.lengthSq() < .04) return false;
      front.normalize();
      right.crossVectors(front, up);
      assembly.quaternion.setFromRotationMatrix(basis.makeBasis(right, front, up));
      return true;
    },
    animate() {
      if (selected) assembly.worldToLocal(eye.copy(camera.position)).divideScalar(selected.radius);
    }
  };
}
