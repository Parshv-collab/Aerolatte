// First screen: Mixamo-rigged robot with ledge-peek entrance, two-bone IK,
// articulated neck/head/shoulder lag, emissive visor & chest core, and pointer-follow idle.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SHOTS, LOOK, frame as lens } from './stage-shots.js';

// ---- Model & bone map ----
const ROBOT_MODEL_PATH = './assets/robot/robot.glb';

const BONES = {
  hips: 'mixamorig:Hips',
  spine: 'mixamorig:Spine',
  spine1: 'mixamorig:Spine1',
  chest: 'mixamorig:Spine2',
  neck: 'mixamorig:Neck',
  head: 'mixamorig:Head',
  headTop: 'mixamorig:HeadTop_End',
  leftShoulder: 'mixamorig:LeftShoulder',
  leftArm: 'mixamorig:LeftArm',
  leftForeArm: 'mixamorig:LeftForeArm',
  leftHand: 'mixamorig:LeftHand',
  rightShoulder: 'mixamorig:RightShoulder',
  rightArm: 'mixamorig:RightArm',
  rightForeArm: 'mixamorig:RightForeArm',
  rightHand: 'mixamorig:RightHand',
};

const REQUIRED_BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'leftArm', 'leftForeArm', 'leftHand',
  'rightArm', 'rightForeArm', 'rightHand',
];

// ---- Poses (rotation deltas [rx, ry, rz] for spine/neck/head/shoulders; arms use world-space aimBone) ----
const POSES = {
  looming: {
    spine: [0.02, 0.0, 0.0],
    spine1: [0.03, 0.0, 0.0],
    chest: [0.03, 0.0, 0.0],
    neck: [-0.02, 0.0, 0.0],
    head: [-0.02, 0.0, 0.0],
    leftShoulder: [0.0, 0.0, 0.0],
    rightShoulder: [0.0, 0.0, 0.0],
  },
  peek: {
    spine: [0.10, 0.0, 0.0],
    spine1: [0.08, 0.0, 0.0],
    chest: [0.06, 0.0, 0.0],
    neck: [-0.08, 0.0, 0.0],
    head: [0.06, 0.0, 0.0],
    leftShoulder: [0.0, 0.0, 0.0],
    rightShoulder: [0.0, 0.0, 0.0],
  },
};

// ---- Entrance choreography timings & heights (seconds / metres) ----
const ENTRANCE = {
  gripEnd: 0.9,
  peekEnd: 2.2,
  lookEnd: 4.6,
  riseEnd: 7.2,
  HAND_ABOVE_EDGE_PX: 82, // knuckles & curled fingertips above bottom edge
  handSpreadScale: 0.89,  // <= 1.0 keeps hands at or inside shoulder width
  handDepthZ: 0.22,
  peekHeight: 0.09,       // only head & top of shoulders clear the ledge during peek
  finalOffsetX: 0.14,
  finalOffsetY: 0.05,
  faceUserOffset: -0.06,  // slight offset from dead-on camera facing (0 = dead-on)
  modelHeight: 1.15,
};

// ---- Emissive glow attachments (local to head & chest bones) ----
const GLOW_PARTS = {
  visor: {
    pos: [0.0, 0.08, 0.13],
    size: [0.55, 0.11], // scaled by headTop height
    color: 0x38a8ff,
    lightIntensity: 1.6,
    lightDistance: 0.9,
  },
};

// ---- Chest reactor core (UV-painted emissive + recessed lens + short-range rim light) ----
const CORE_ENABLED = true;
const CORE = {
  pos: [0.0, -0.052, 0.152], // starting offset from Spine2 for raycast
  CORE_UV_RADIUS: 0.018,     // UV-space radius of painted glow
  CORE_UV_ASPECT: 1.0,       // X/Y aspect ratio if UV island is stretched
  emissiveStrength: 1.15,    // base emissiveIntensity multiplier
  lensRadius: 0.016,         // recessed lens radius (m)
  lensInset: 0.006,          // recessed behind rim plane (5-10 mm)
  color: 0x4aa3ff,
  hotColor: 0xdff4ff,
  baseBrightness: 0.78,
  pulseHz: 0.75,
  flickerInterval: [1.5, 5.0],
  flickerDepth: [0.1, 0.3],
  lightIntensity: 0.40,      // short-range rim light
  lightDistance: 0.04,       // tight falloff right around socket rim
  lightOffset: 0.02,         // 2 cm in front of socket
  pointerBoost: true,
};

// ---- Idle motions scheduler & timings ----
const MOTIONS = {
  startDelay: 4.0,           // seconds after onEntered before first motion
  gap: [6.0, 14.0],          // calm gap (seconds, seeded random)
  blendIn: 0.5,              // weight 0 -> 1 fade-in
  blendOut: 0.6,             // weight 1 -> 0 fade-out
  pointerPause: 3.0,         // pause scheduler for 3s when pointer moves over robot
  driftWarnDeg: 0.5,         // log warning if end-of-motion bone drift exceeds 0.5 deg
  B: { enabled: true, duration: 8.0, tapStandOff: 0.01 },
  C: { enabled: true, duration: 14.0, cooldown: 90.0, shutdownDur: 3.6, emptyDur: 2.5, rebootSpeed: 1.2 },
  D: { enabled: true, duration: 4.0, maxHeadDeg: 55, curiousTiltDeg: 8, visorBoost: 0.26 },
};

const THEME = {
  ink: 0x070a08,
  envBottom: 0x070908,
  envTop: 0x1a201b,
  envGlow: 0x2a332b,
  rim: 0xd8e0d8,
  key: 0xfff8ee,
  hemiSky: 0x343c35,
  hemiGround: 0x0a0d0a,
  emberA: 0xaee644,
  emberB: 0xffe478,
  glintA: 0x9ed842,
  glintB: 0xfff096,
};

const INK = new THREE.Color(THEME.ink);

// ---- Easing & math helpers ----
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const seg = (t, a, b) => clamp01((t - a) / Math.max(1e-5, b - a));
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp01(t), 4);
const easeInOutCubic = (t) => {
  t = clamp01(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
const smootherstep = (t) => {
  t = clamp01(t);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const easeOutBack = (t, s = 1.70158) => {
  t = clamp01(t) - 1;
  return 1 + (s + 1) * t * t * t + s * t * t;
};

function spring(state, target, omega, dt) {
  const x = state.x - target, v = state.v;
  const e = Math.exp(-omega * dt);
  state.x = target + (x + (v + omega * x) * dt) * e;
  state.v = (v - omega * (v + omega * x) * dt) * e;
  return state.x;
}

const stripColons = (s) => String(s || '').replace(/:/g, '');

// ---- Backdrop shader (natural backgroundphoto with depth-of-field blur & vignette) ----
function backdropMesh(tex) {
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      map: { value: tex },
      uView: { value: new THREE.Vector2(1, 1) },
      uImg: { value: new THREE.Vector2(tex.image.width, tex.image.height) },
      uFocus: { value: new THREE.Vector2(0.55, 0.45) },
      uShift: { value: new THREE.Vector2() },
      uZoom: { value: 1.06 },
      uTime: { value: 0 },
      uInk: { value: INK },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0.9999, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec2 uView, uImg, uFocus, uShift;
      uniform float uZoom, uTime;
      uniform vec3 uInk;
      varying vec2 vUv;
      void main() {
        float va = uView.x / uView.y, ia = uImg.x / uImg.y;
        vec2 s = va > ia ? vec2(1.0, ia / va) : vec2(va / ia, 1.0);
        s /= uZoom;
        vec2 lo = s * 0.5, hi = 1.0 - s * 0.5;
        vec2 c = clamp(uFocus, lo, hi) + uShift * (hi - lo);
        vec2 uv = c + (vUv - 0.5) * s;
        vec2 px = 1.0 / uImg;

        // Smooth 12-tap bokeh blur so the ruins sit softly behind the robot & text
        float blurR = mix(4.2, 7.5, smoothstep(0.25, 0.95, distance(vUv, vec2(0.62, 0.45))));
        vec3 col = vec3(0.0);
        for (int i = 0; i < 12; i++) {
          float a = float(i) * 2.39996;
          float rad = sqrt((float(i) + 0.5) / 12.0) * blurR;
          col += textureLod(map, uv + vec2(cos(a), sin(a)) * px * rad, 1.6).rgb;
        }
        col /= 12.0;

        // Sync atmosphere: subtle contrast & darkening for foreground readability
        col *= 0.64;
        col = mix(col, uInk, smoothstep(0.42, 0.0, vUv.y) * 0.88);
        col = mix(col, uInk, smoothstep(0.55, 0.0, vUv.x) * 0.42);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// ---- Realistic wandering fireflies (mid/background + close bokeh) ----
function embers(count) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3), seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    const calibre = r < 0.14 ? 2 : r < 0.55 ? 1 : 0;
    pos.set([(Math.random() - 0.5) * 5.6, (Math.random() - 0.15) * 2.8, (Math.random() - 0.5) * 4.5], i * 3);
    seed.set([Math.random(), Math.random(), Math.random(), calibre], i * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPx: { value: 1 },
      uCenter: { value: new THREE.Vector3() },
      uColA: { value: new THREE.Color(THEME.emberA) },
      uColB: { value: new THREE.Color(THEME.emberB) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime, uPx;
      uniform vec3 uCenter, uColA, uColB;
      varying float vA; varying float vSoft; varying vec3 vCol;
      void main() {
        vec3 p = position;
        // Organic wandering flight (meandering figure-8 / curved hover, not rising sparks)
        float sp = 0.22 + seed.y * 0.28;
        p.x += sin(uTime * sp + seed.x * 6.283) * 0.42 + cos(uTime * sp * 0.63 + seed.z * 11.0) * 0.22;
        p.y += sin(uTime * (sp * 0.85) + seed.z * 6.283) * 0.28 + cos(uTime * 0.19 + seed.x * 9.0) * 0.14;
        p.z += cos(uTime * (sp * 0.72) + seed.x * 8.0) * 0.35;
        p += uCenter;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float big = step(1.5, seed.w), mid = step(0.5, seed.w) - big;
        float size = mix(2.4, 4.6, mid) + big * 18.0;
        gl_PointSize = size * uPx * (2.2 / -mv.z);
        vSoft = big;
        // Bioluminescent flash-pulse cycle: dark resting period, then warm glow pulse
        float period = 3.2 + seed.y * 4.2;
        float ph = fract(uTime / period + seed.x);
        float pulse = pow(max(0.0, sin(smoothstep(0.15, 0.75, ph) * 3.14159)), 2.4);
        float shimmer = 0.82 + 0.18 * sin(uTime * 11.0 + seed.z * 25.0);
        vA = (0.06 + 0.94 * pulse) * shimmer * mix(0.65, 0.95, mid) * mix(1.0, 0.22, big);
        vCol = mix(uColA, uColB, seed.z * 0.65 + pulse * 0.35);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vSoft; varying vec3 vCol;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float halo = smoothstep(1.0, 0.0, d);
        float core = smoothstep(0.42, 0.0, d);
        float bokeh = smoothstep(1.0, 0.55, d) * 0.65 + smoothstep(0.6, 0.0, d) * 0.35;
        float shape = mix(halo * halo * 0.65 + core * 0.9, bokeh, vSoft);
        vec3 col = mix(vCol, vec3(1.0, 0.98, 0.82), core * (1.0 - vSoft) * 0.55);
        gl_FragColor = vec4(col * 1.9, shape * vA);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

function flyers(count) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3), seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    pos.set([(Math.random() - 0.5) * 1.7, (Math.random() - 0.4) * 1.1, -(0.55 + Math.random() * 1.1)], i * 3);
    seed.set([Math.random(), 4.0 + Math.random() * 4.5, Math.random(), Math.random()], i * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPx: { value: 1 },
      uTan: { value: 0.4 },
      uAspect: { value: 1.6 },
      uColA: { value: new THREE.Color(THEME.glintA) },
      uColB: { value: new THREE.Color(THEME.glintB) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime, uPx, uTan, uAspect;
      uniform vec3 uColA, uColB;
      varying float vA; varying vec3 vCol;
      void main() {
        float d = -position.z;
        float hy = uTan * d, hx = hy * uAspect;
        float sp = 0.25 + seed.z * 0.25;
        vec3 p = vec3(
          (position.x + sin(uTime * sp + seed.x * 6.28) * 0.32) * hx,
          (position.y + cos(uTime * sp * 0.8 + seed.w * 6.28) * 0.24) * hy,
          position.z
        );
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (18.0 + seed.w * 22.0) * uPx * (0.9 / d);
        float ph = fract(uTime / seed.y + seed.x);
        float pulse = pow(max(0.0, sin(smoothstep(0.1, 0.85, ph) * 3.14159)), 2.2);
        vA = pulse * mix(0.28, 0.52, seed.w);
        vCol = mix(uColA, uColB, pulse * 0.6 + seed.z * 0.4);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying vec3 vCol;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float glow = pow(smoothstep(1.0, 0.0, d), 2.0);
        float core = smoothstep(0.32, 0.0, d) * 0.75;
        vec3 col = mix(vCol, vec3(1.0, 0.97, 0.80), core * 0.6);
        gl_FragColor = vec4(col * 1.5, (glow * 0.7 + core) * vA);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 10;
  return pts;
}

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
    uGrain: { value: 1 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uGrain;
    uniform vec2 uRes;
    varying vec2 vUv;
    uvec3 pcg(uvec3 v) {
      v = v * 1664525u + 1013904223u;
      v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
      v ^= v >> 16u;
      v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
      return v;
    }
    void main() {
      vec2 c = vUv - 0.5;
      float r2 = dot(c, c);
      vec2 off = c * r2 * 0.012;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, 0.92);
      col *= mix(1.0, 0.44, smoothstep(0.12, 0.68, r2 * 1.4));
      uvec3 r = pcg(uvec3(uvec2(vUv * uRes), uint(floor(uTime * 24.0))));
      vec3 f = vec3(r) / 4294967295.0;
      float g = (f.x + f.y + f.z) / 3.0;
      col = mix(col, vec3(g), 0.067 * uGrain);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// ---- World-Space Bone Aiming & Two-Bone Elbow Solver ----
const _ik = {
  pA: new THREE.Vector3(), pB: new THREE.Vector3(), pC: new THREE.Vector3(),
  d1: new THREE.Vector3(), d2: new THREE.Vector3(), tgtDir: new THREE.Vector3(),
  poleDir: new THREE.Vector3(), desiredMid: new THREE.Vector3(),
  qWorld: new THREE.Quaternion(), qParent: new THREE.Quaternion(), qDelta: new THREE.Quaternion(),
  mBasis: new THREE.Matrix4(), xAx: new THREE.Vector3(), yAx: new THREE.Vector3(), zAx: new THREE.Vector3(),
};

function aimBone(bone, childBone, targetWorldPos, weight = 1.0) {
  if (!bone || !childBone || weight <= 0.001) return;
  bone.updateWorldMatrix(true, false);
  childBone.updateWorldMatrix(true, false);
  bone.getWorldPosition(_ik.pA);
  childBone.getWorldPosition(_ik.pB);

  _ik.d1.subVectors(_ik.pB, _ik.pA);
  _ik.d2.subVectors(targetWorldPos, _ik.pA);
  if (_ik.d1.lengthSq() < 1e-8 || _ik.d2.lengthSq() < 1e-8) return;
  _ik.d1.normalize();
  _ik.d2.normalize();

  _ik.qDelta.setFromUnitVectors(_ik.d1, _ik.d2);
  bone.getWorldQuaternion(_ik.qWorld);
  _ik.qWorld.premultiply(_ik.qDelta);
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_ik.qParent);
    _ik.qDelta.copy(_ik.qParent).invert().multiply(_ik.qWorld);
  } else {
    _ik.qDelta.copy(_ik.qWorld);
  }
  bone.quaternion.slerp(_ik.qDelta, clamp01(weight));
  bone.updateWorldMatrix(true, true);
}

function computeElbowTarget(shoulderPos, handTarget, l1, l2, poleDirWorld, outElbow) {
  _ik.tgtDir.subVectors(handTarget, shoulderPos);
  const rawDist = _ik.tgtDir.length();
  const minD = Math.abs(l1 - l2) + 1e-4;
  const maxD = (l1 + l2) - 1e-4;
  const dist = Math.max(minD, Math.min(maxD, rawDist));
  if (rawDist < 1e-6) _ik.tgtDir.set(0, -1, 0);
  else _ik.tgtDir.divideScalar(rawDist);

  const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _ik.poleDir.copy(poleDirWorld).addScaledVector(_ik.tgtDir, -poleDirWorld.dot(_ik.tgtDir));
  if (_ik.poleDir.lengthSq() < 1e-6) _ik.poleDir.set(0, 0, -1);
  _ik.poleDir.normalize();

  outElbow.copy(shoulderPos)
    .addScaledVector(_ik.tgtDir, l1 * cosA)
    .addScaledVector(_ik.poleDir, l1 * sinA);
  return outElbow;
}

function orientHandOnLedge(handBone, fingerRefBone, bindLocalFwd, forwardWorld, upWorld, weight = 1.0) {
  if (!handBone || weight <= 0.001) return;
  handBone.updateWorldMatrix(true, false);
  // Aim hand's finger axis toward forwardWorld, then twist so palm faces down (hand up -> upWorld)
  if (fingerRefBone) {
    aimBone(handBone, fingerRefBone, handBone.getWorldPosition(_ik.pA).clone().add(forwardWorld), weight);
  }
  handBone.updateWorldMatrix(true, false);
  handBone.getWorldQuaternion(_ik.qWorld);
  // Align local up (0, 1, 0) or twist around forwardWorld toward upWorld
  _ik.zAx.copy(forwardWorld).normalize();
  _ik.xAx.crossVectors(upWorld, _ik.zAx).normalize();
  _ik.yAx.crossVectors(_ik.zAx, _ik.xAx).normalize();
  _ik.mBasis.makeBasis(_ik.xAx, _ik.yAx, _ik.zAx);
  const qTargetWorld = _ik.qDelta.setFromRotationMatrix(_ik.mBasis);
  if (bindLocalFwd) qTargetWorld.multiply(bindLocalFwd);
  if (handBone.parent) {
    handBone.parent.getWorldQuaternion(_ik.qParent);
    qTargetWorld.premultiply(_ik.qParent.invert());
  }
  handBone.quaternion.slerp(qTargetWorld, clamp01(weight));
  handBone.updateWorldMatrix(true, true);
}

// ---------------------------------------------------------------- mount
export async function mount(root, opts) {
  const reduced = false;
  const narrow = () => innerWidth < innerHeight * 1.05;
  const nav = navigator;
  const light = innerWidth < 900 || (nav.deviceMemory && nav.deviceMemory < 4) || nav.connection?.saveData;

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
  const dprCap = Math.min(devicePixelRatio, light ? 1.25 : 1.5);
  let dprScale = 1;
  renderer.setPixelRatio(dprCap);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = INK;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60);

  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uBot: { value: new THREE.Color(THEME.envBottom) },
      uTop: { value: new THREE.Color(THEME.envTop) },
      uGlow: { value: new THREE.Color(THEME.envGlow) },
    },
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vP; uniform vec3 uBot, uTop, uGlow; void main(){ vec3 d = normalize(vP);
      vec3 col = mix(uBot, uTop, smoothstep(-0.2, 0.8, d.y));
      col += uGlow * pow(max(dot(d, normalize(vec3(-0.7, 0.45, -0.55))), 0.0), 6.0);
      gl_FragColor = vec4(col, 1.0); }`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;

  const rim = new THREE.DirectionalLight(THEME.rim, 3.2);
  const key = new THREE.DirectionalLight(THEME.key, 2.0);
  const hemi = new THREE.HemisphereLight(THEME.hemiSky, THEME.hemiGround, 0.55);
  const warmFill = new THREE.DirectionalLight(0xff6a2b, 0.35);
  warmFill.position.set(-2.5, -1.8, 1.5);
  scene.add(warmFill);
  const rightRim = new THREE.DirectionalLight(0xb8e2ff, 4.2);
  rightRim.position.set(3.2, 2.0, -2.8);
  scene.add(rightRim);
  const topBackRim = new THREE.DirectionalLight(0xd8ecff, 3.8);
  topBackRim.position.set(0.0, 3.2, -3.5);
  scene.add(topBackRim);
  scene.fog = new THREE.FogExp2(0x0b1220, 0.045);
  scene.add(rim, rim.target, key, key.target, hemi);

  const backTex = await new THREE.TextureLoader().loadAsync(opts.backdrop);
  backTex.colorSpace = THREE.SRGBColorSpace;
  backTex.generateMipmaps = true;
  backTex.minFilter = THREE.LinearMipmapLinearFilter;
  const back = backdropMesh(backTex);
  scene.add(back);

  const sparks = embers(light ? 70 : 130);
  scene.add(sparks);
  const glints = flyers(light ? 4 : 6);
  scene.add(glints);

  // Depth-only occluder plane at the window's bottom ledge (hides lower body cleanly)
  const occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
  const occluder = new THREE.Mesh(new THREE.PlaneGeometry(12, 8), occluderMat);
  occluder.renderOrder = -1;
  scene.add(occluder);

  const rig = new THREE.Group();
  const robotWrap = new THREE.Group();
  rig.add(robotWrap);
  scene.add(rig);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.13, 0.35, 0.90);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  if (new URLSearchParams(location.search).has('nograin')) grade.uniforms.uGrain.value = 0;

  // ---- Load robot.glb ----
  let gltf;
  try {
    gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(ROBOT_MODEL_PATH, (e) => {
      if (e.total) opts.onProgress?.(Math.min(0.99, e.loaded / e.total));
    });
  } catch (err) {
    console.warn(`robot: failed to load ${ROBOT_MODEL_PATH} — falling back to page without model.`, err);
    throw err;
  }

  const model = gltf.scene;
  const rawBones = {};
  const restQ = {};
  const emissiveMats = [];

  model.traverse((o) => {
    if (o.isBone) {
      const clean = stripColons(o.name);
      rawBones[clean] = o;
      restQ[clean] = o.quaternion.clone();
    }
    if (o.isMesh) {
      o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        m.envMapIntensity = 0.45;
        if (m.emissiveMap || (m.emissive && (m.emissive.r > 0.02 || m.emissive.g > 0.02 || m.emissive.b > 0.02))) {
          const base = Math.max(1.2, m.emissiveIntensity || 1.2);
          m.emissiveIntensity = base;
          emissiveMats.push({ mat: m, base });
        }
      });
    }
  });

  // Log every bone name as three.js sees it
  console.log('robot.glb bones (three.js):', Object.keys(rawBones));

  const getBone = (keyOrName) => {
    const target = BONES[keyOrName] || keyOrName;
    return rawBones[stripColons(target)] || null;
  };

  // Validate required bones
  const missing = REQUIRED_BONES.filter((k) => !getBone(k));
  if (missing.length) {
    console.warn('robot: missing required Mixamo bone(s):', missing.map((k) => BONES[k]));
    throw new Error(`Missing required bones: ${missing.join(', ')}`);
  }

  // Optional finger chains
  const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];
  const fingerChains = { left: [], right: [] };
  ['Left', 'Right'].forEach((side) => {
    FINGER_NAMES.forEach((f, fi) => {
      const chain = [];
      for (let j = 1; j <= 3; j++) {
        const b = getBone(`mixamorig${side}Hand${f}${j}`);
        if (b) chain.push({ bone: b, key: stripColons(b.name), var: 0.85 + ((fi * 37) % 10) * 0.03 });
      }
      if (chain.length) fingerChains[side.toLowerCase()].push(chain);
    });
  });

  // Auto-fit bounding box
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const normScale = ENTRANCE.modelHeight / Math.max(0.001, size.y);
  model.scale.setScalar(normScale);
  model.position.set(
    -center.x * normScale,
    -(box.min.y + size.y * 0.78) * normScale,
    -center.z * normScale,
  );

  robotWrap.add(model);

  // ---- Detect model facing, left/right world sides, and bind bone lengths ----
  model.updateWorldMatrix(true, true);
  const wPos = (b) => b.getWorldPosition(new THREE.Vector3());
  const bLArm = getBone('leftArm'), bLFore = getBone('leftForeArm'), bLHand = getBone('leftHand');
  const bRArm = getBone('rightArm'), bRFore = getBone('rightForeArm'), bRHand = getBone('rightHand');

  const pLA = wPos(bLArm), pRA = wPos(bRArm);
  const pLF = wPos(bLFore), pLH = wPos(bLHand);
  const pRF = wPos(bRFore), pRH = wPos(bRHand);

  const sideX_L = Math.sign(pLA.x - pRA.x) || 1;
  const shoulderVec = new THREE.Vector3().subVectors(pLA, pRA).setY(0).normalize();
  let modelForward = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), shoulderVec).normalize();

  // Verify forward against toes vs heels if present (toes are in front of heels)
  const bToe = getBone('mixamorigLeftToeBase') || getBone('mixamorigRightToeBase');
  const bFoot = getBone('mixamorigLeftFoot') || getBone('mixamorigRightFoot');
  if (bToe && bFoot) {
    const footToToe = new THREE.Vector3().subVectors(wPos(bToe), wPos(bFoot)).setY(0);
    if (footToToe.lengthSq() > 1e-6 && footToToe.dot(modelForward) < 0) {
      modelForward.negate();
    }
  }

  const rigMetrics = {
    sideX_L,
    leftDirLocal: shoulderVec.clone(), // points from right shoulder -> left shoulder in model bind space
    forwardLocal: modelForward.clone(),
    L1_L: pLA.distanceTo(pLF),
    L2_L: pLF.distanceTo(pLH),
    L1_R: pRA.distanceTo(pRF),
    L2_R: pRF.distanceTo(pRH),
    swapLR: false,
    flipFwd: false,
  };
  console.log('robot rig detection:', {
    modelFacing: rigMetrics.forwardLocal.toArray().map((n) => +n.toFixed(3)),
    leftArmSideX: sideX_L > 0 ? '+X' : '-X',
    leftLengths: [+rigMetrics.L1_L.toFixed(3), +rigMetrics.L2_L.toFixed(3)],
    rightLengths: [+rigMetrics.L1_R.toFixed(3), +rigMetrics.L2_R.toFixed(3)],
  });

  // ---- Electric sparks & jagged arcs along the arms ----
  function createArmSparks() {
    const group = new THREE.Group();
    scene.add(group);
    const arcs = [];
    const sparkCount = 16;
    const sparkPos = new Float32Array(sparkCount * 3);
    const sparkVel = Array.from({ length: sparkCount }, () => new THREE.Vector3());
    const sparkLife = new Float32Array(sparkCount);

    const pairs = [
      [bLArm, bLFore], [bLFore, bLHand],
      [bRArm, bRFore], [bRFore, bRHand],
    ];
    pairs.forEach(([a, b], idx) => {
      const pts = Array.from({ length: 7 }, () => new THREE.Vector3());
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: 0xff9a2e, // real fire/welding spark orange-amber
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      group.add(line);
      arcs.push({ a, b, line, geo, mat, nextAt: 0.4 + idx * 0.55, offAt: 0, reseedAt: 0 });
    });

    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0xffd27d, // hot gold-white fire sparks
      size: 0.017,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ptsMesh = new THREE.Points(pGeo, pMat);
    ptsMesh.frustumCulled = false;
    group.add(ptsMesh);

    const _pA = new THREE.Vector3(), _pB = new THREE.Vector3(), _tmp = new THREE.Vector3();
    let sparkIdx = 0;

    return function updateArmSparks(nowTime, dt, active, boost = 0) {
      group.visible = active && !reduced;
      if (!group.visible) return;

      for (const arc of arcs) {
        if (nowTime >= arc.nextAt) {
          arc.offAt = nowTime + 0.08 + Math.random() * 0.12;
          arc.nextAt = arc.offAt + (0.45 + Math.random() * 1.4) / (1 + boost * 1.5);
          arc.reseedAt = 0;
        }
        const isOn = nowTime < arc.offAt;
        arc.mat.opacity = isOn ? (0.65 + Math.random() * 0.35) : 0;
        if (isOn && nowTime >= arc.reseedAt) {
          arc.reseedAt = nowTime + 0.035;
          arc.a.getWorldPosition(_pA);
          arc.b.getWorldPosition(_pB);
          const posAttr = arc.geo.attributes.position;
          for (let i = 0; i < 7; i++) {
            const u = i / 6;
            _tmp.lerpVectors(_pA, _pB, u);
            if (i > 0 && i < 6) {
              _tmp.x += (Math.random() - 0.5) * 0.045;
              _tmp.y += (Math.random() - 0.5) * 0.045;
              _tmp.z += (Math.random() - 0.5) * 0.045;
            }
            posAttr.setXYZ(i, _tmp.x, _tmp.y, _tmp.z);
          }
          posAttr.needsUpdate = true;

          // Emit 1-2 tiny popping spark motes from the arc midpoint
          for (let k = 0; k < 2; k++) {
            const si = sparkIdx % sparkCount;
            sparkIdx++;
            _tmp.lerpVectors(_pA, _pB, 0.3 + Math.random() * 0.5);
            sparkPos[si * 3] = _tmp.x;
            sparkPos[si * 3 + 1] = _tmp.y;
            sparkPos[si * 3 + 2] = _tmp.z;
            sparkVel[si].set((Math.random() - 0.5) * 0.45, Math.random() * 0.35 - 0.05, (Math.random() - 0.5) * 0.45);
            sparkLife[si] = 0.22 + Math.random() * 0.18;
          }
        }
      }

      for (let i = 0; i < sparkCount; i++) {
        if (sparkLife[i] > 0) {
          sparkLife[i] -= dt;
          sparkVel[i].y -= 0.9 * dt;
          sparkPos[i * 3] += sparkVel[i].x * dt;
          sparkPos[i * 3 + 1] += sparkVel[i].y * dt;
          sparkPos[i * 3 + 2] += sparkVel[i].z * dt;
          if (sparkLife[i] <= 0) sparkPos[i * 3 + 1] = -999;
        } else {
          sparkPos[i * 3 + 1] = -999;
        }
      }
      pGeo.attributes.position.needsUpdate = true;
    };
  }
  const updateArmSparks = createArmSparks();

  // Optional hand-to-finger basis offset for lookAt wrist orientation
  const bLMid = getBone('mixamorigLeftHandMiddle1') || getBone('mixamorigLeftHandIndex1');
  const bRMid = getBone('mixamorigRightHandMiddle1') || getBone('mixamorigRightHandIndex1');
  const computeHandOffset = (handB, midB) => {
    if (!handB || !midB) return new THREE.Quaternion();
    const hp = wPos(handB), mp = wPos(midB);
    const fwd = mp.sub(hp).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(up, fwd).normalize();
    up.crossVectors(fwd, right).normalize();
    const m = new THREE.Matrix4().makeBasis(right, up, fwd);
    const qWorld = new THREE.Quaternion().setFromRotationMatrix(m);
    const qHand = handB.getWorldQuaternion(new THREE.Quaternion());
    return qWorld.invert().multiply(qHand);
  };
  const handOffsetL = computeHandOffset(bLHand, bLMid);
  const handOffsetR = computeHandOffset(bRHand, bRMid);

  // Glow parts attached to head & chest bones, sized via headTop
  const headBone = getBone('head');
  const headTopBone = getBone('headTop');
  const chestBone = getBone('chest');
  const headSpan = headBone && headTopBone
    ? headBone.getWorldPosition(new THREE.Vector3()).distanceTo(headTopBone.getWorldPosition(new THREE.Vector3())) / normScale
    : 0.22;

  const invScale = 1 / normScale;

  // ---- Raycast from chestBone forward through CORE.pos to find exact socket hit & UV ----
  model.updateWorldMatrix(true, true);
  chestBone.updateWorldMatrix(true, true);
  const chestWorld = chestBone.getWorldPosition(new THREE.Vector3());
  const approxSocket = chestBone.localToWorld(
    new THREE.Vector3(CORE.pos[0] * invScale, CORE.pos[1] * invScale, CORE.pos[2] * invScale),
  );
  const rayOrig = approxSocket.clone().add(new THREE.Vector3(0, 0, 0.35));
  const rayDir = new THREE.Vector3(0, 0, -1);
  const coreRay = new THREE.Raycaster(rayOrig, rayDir, 0.01, 1.0);
  const robotMeshes = [];
  model.traverse((o) => { if (o.isMesh) robotMeshes.push(o); });
  const coreHits = coreRay.intersectObjects(robotMeshes, false);

  let coreHit = coreHits.length ? coreHits[0] : null;
  if (!coreHit) {
    coreRay.set(chestWorld.clone().add(new THREE.Vector3(0, -0.04, 0.35)), rayDir);
    const retry = coreRay.intersectObjects(robotMeshes, false);
    if (retry.length) coreHit = retry[0];
  }

  let hitWorld = coreHit ? coreHit.point.clone() : approxSocket.clone();
  let hitNormal = new THREE.Vector3(0, 0, 1);
  if (coreHit && coreHit.face) {
    hitNormal.copy(coreHit.face.normal).transformDirection(coreHit.object.matrixWorld).normalize();
  }
  const hitUV = coreHit && coreHit.uv ? coreHit.uv.clone() : new THREE.Vector2(0.5, 0.5);
  console.log('[chest core raycast]', {
    hitPoint: hitWorld.toArray().map((n) => +n.toFixed(4)),
    uv: [+(hitUV.x.toFixed(4)), +(hitUV.y.toFixed(4))],
    normal: hitNormal.toArray().map((n) => +n.toFixed(3)),
  });

  // ---- 1) Paint soft radial glow + faint rim tint directly into emissiveMap ----
  const paintedMaps = [];
  function paintEmissiveCanvas(srcTex, uv, radius, aspect) {
    const img = srcTex?.image;
    const W = img?.width || 1024, H = img?.height || 1024;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#000000';
    g.fillRect(0, 0, W, H);
    if (img) {
      try { g.drawImage(img, 0, 0, W, H); } catch {}
    }
    const flipY = srcTex ? srcTex.flipY : false;
    const cx = uv.x * W;
    const cy = (flipY ? 1 - uv.y : uv.y) * H;
    const rx = Math.max(2, radius * W * aspect);
    const ry = Math.max(2, radius * H);

    g.save();
    g.translate(cx, cy);
    g.scale(rx * 2.2, ry * 2.2);
    const rimGrad = g.createRadialGradient(0, 0, 0.2, 0, 0, 1.0);
    rimGrad.addColorStop(0.0, 'rgba(74, 163, 255, 0.14)');
    rimGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    g.fillStyle = rimGrad;
    g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
    g.restore();

    g.save();
    g.translate(cx, cy);
    g.scale(rx, ry);
    const coreGrad = g.createRadialGradient(0, 0, 0.0, 0, 0, 1.0);
    coreGrad.addColorStop(0.0, 'rgba(235, 248, 255, 1.0)');
    coreGrad.addColorStop(0.45, 'rgba(74, 163, 255, 0.85)');
    coreGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
    g.fillStyle = coreGrad;
    g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
    g.restore();

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = flipY;
    return { cv, g, tex, srcImg: img, flipY, W, H };
  }

  function repaintAllEmissive() {
    for (const pm of paintedMaps) {
      const { g, tex, srcImg, flipY, W, H } = pm;
      g.fillStyle = '#000000';
      g.fillRect(0, 0, W, H);
      if (srcImg) { try { g.drawImage(srcImg, 0, 0, W, H); } catch {} }
      const cx = hitUV.x * W;
      const cy = (flipY ? 1 - hitUV.y : hitUV.y) * H;
      const rx = Math.max(2, CORE.CORE_UV_RADIUS * W * CORE.CORE_UV_ASPECT);
      const ry = Math.max(2, CORE.CORE_UV_RADIUS * H);

      g.save();
      g.translate(cx, cy);
      g.scale(rx * 2.2, ry * 2.2);
      const rimGrad = g.createRadialGradient(0, 0, 0.2, 0, 0, 1.0);
      rimGrad.addColorStop(0.0, 'rgba(74, 163, 255, 0.14)');
      rimGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      g.fillStyle = rimGrad;
      g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
      g.restore();

      g.save();
      g.translate(cx, cy);
      g.scale(rx, ry);
      const coreGrad = g.createRadialGradient(0, 0, 0.0, 0, 0, 1.0);
      coreGrad.addColorStop(0.0, 'rgba(235, 248, 255, 1.0)');
      coreGrad.addColorStop(0.45, 'rgba(74, 163, 255, 0.85)');
      coreGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
      g.fillStyle = coreGrad;
      g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
      g.restore();
      tex.needsUpdate = true;
    }
  }

  if (coreHit) {
    for (const entry of emissiveMats) {
      const m = entry.mat;
      const pm = paintEmissiveCanvas(m.emissiveMap, hitUV, CORE.CORE_UV_RADIUS, CORE.CORE_UV_ASPECT);
      m.emissiveMap = pm.tex;
      m.emissive.setHex(0xffffff);
      m.needsUpdate = true;
      paintedMaps.push(pm);
    }
  }

  // ---- 2) Recessed inset lens (depthTest: true, depthWrite: true, custom ShaderMaterial) ----
  const lensMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(CORE.color) },
      uHot: { value: new THREE.Color(CORE.hotColor) },
      uIntensity: { value: 0.78 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = normalize(-mv.xyz);
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor, uHot;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vNormal, vView;
      void main() {
        vec2 c = vUv * 2.0 - 1.0;
        float r = length(c);
        float core = smoothstep(0.95, 0.0, r);
        vec3 col = mix(uColor * 0.25, uHot, pow(core, 1.6)) * uIntensity;
        float ndv = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        col *= mix(0.35, 1.0, pow(ndv, 0.65));
        float spec = smoothstep(0.32, 0.05, length(c - vec2(-0.35, 0.35))) * 0.28;
        col += vec3(0.85, 0.94, 1.0) * spec;
        gl_FragColor = vec4(col, 1.0);
      }`,
    depthTest: true,
    depthWrite: true,
  });
  const lensMesh = new THREE.Mesh(new THREE.CircleGeometry(CORE.lensRadius, 28), lensMat);
  const lensWorld = hitWorld.clone().addScaledVector(hitNormal, -CORE.lensInset);
  const coreSocketLocal = chestBone.worldToLocal(hitWorld.clone());
  lensMesh.position.copy(chestBone.worldToLocal(lensWorld.clone()));
  const qChestInv = chestBone.getWorldQuaternion(new THREE.Quaternion()).invert();
  const coreNormalLocal = hitNormal.clone().applyQuaternion(qChestInv).normalize();
  const qNorm = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), hitNormal);
  lensMesh.quaternion.copy(qChestInv).multiply(qNorm);
  lensMesh.scale.setScalar(invScale);
  lensMesh.visible = CORE_ENABLED;
  chestBone.add(lensMesh);

  // ---- 3) Short-range rim PointLight (2-4 cm out, decay=2, distance=0.32m) ----
  const coreLight = new THREE.PointLight(CORE.color, CORE.lightIntensity * 2.6, CORE.lightDistance * 2.4, 2);
  const lightWorld = hitWorld.clone().addScaledVector(hitNormal, CORE.lightOffset);
  coreLight.position.copy(chestBone.worldToLocal(lightWorld));
  coreLight.visible = CORE_ENABLED;
  chestBone.add(coreLight);

  const coreBaseCol = new THREE.Color(CORE.color);
  const coreHotCol = new THREE.Color(CORE.hotColor);
  const _coreCol = new THREE.Color();

  // Seeded PRNG & flicker state for chest core
  let fSeed = 7919;
  const fRand = () => { fSeed = (fSeed * 16807) % 2147483647; return (fSeed - 1) / 2147483646; };
  const flicker = {
    nextAt: 2.0,
    phase: 'idle', // 'idle' | 'dip1' | 'gap' | 'dip2' | 'recover'
    t0: 0,
    dur: 0.08,
    depth: 0.2,
    double: false,
  };

  // ---- Pose helpers (deltas applied to bind pose) ----
  const _eul = new THREE.Euler(0, 0, 0, 'YXZ');
  const _qTmp = new THREE.Quaternion();

  function resetToBindPose() {
    for (const k of Object.keys(rawBones)) {
      rawBones[k].quaternion.copy(restQ[k]);
    }
  }

  function applyPoseDelta(boneKey, rx, ry, rz, weight = 1.0) {
    const b = getBone(boneKey);
    if (!b) return;
    const rq = restQ[stripColons(b.name)];
    if (!rq) return;
    _eul.set(rx * weight, ry * weight, rz * weight, 'YXZ');
    _qTmp.setFromEuler(_eul);
    b.quaternion.copy(rq).multiply(_qTmp);
  }

  function addPoseDelta(boneKey, rx, ry, rz) {
    const b = getBone(boneKey);
    if (!b) return;
    _eul.set(rx, ry, rz, 'YXZ');
    _qTmp.setFromEuler(_eul);
    b.quaternion.multiply(_qTmp);
  }

  function pose(name, overrides = {}, weight = 1.0) {
    const base = POSES[name] || {};
    for (const [k, v] of Object.entries(base)) {
      applyPoseDelta(k, v[0], v[1], v[2], weight);
    }
    for (const [k, v] of Object.entries(overrides)) {
      applyPoseDelta(k, v[0], v[1], v[2], weight);
    }
  }

  function blendPoses(nameA, nameB, alpha) {
    const a = POSES[nameA] || {}, b = POSES[nameB] || {};
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const va = a[k] || [0, 0, 0], vb = b[k] || [0, 0, 0];
      applyPoseDelta(
        k,
        THREE.MathUtils.lerp(va[0], vb[0], alpha),
        THREE.MathUtils.lerp(va[1], vb[1], alpha),
        THREE.MathUtils.lerp(va[2], vb[2], alpha),
        1.0,
      );
    }
  }

  // ---- State & framing ----
  let shot = SHOTS[0];
  const aim = new THREE.Vector3(-0.5, 1.8, 0.95);
  const yaw = { x: 0, v: 0 }, pitch = { x: 0, v: 0 }, par = { x: 0, v: 0 }, parY = { x: 0, v: 0 };
  const pointer = { x: 0.2, y: 0, at: -1e9 };
  const UP = new THREE.Vector3(0, 1, 0);
  const MIRROR_SHIFT = { wide: [-0.33, 0.06], phone: [0, 0.04] };
  const shift = { x: 0, y: 0, ready: false };
  const mMirror = new THREE.Matrix4(), mTmp = new THREE.Matrix4();
  const tmpV = new THREE.Vector3(), _unproj = new THREE.Vector3();
  const _tL = new THREE.Vector3(), _tR = new THREE.Vector3(), _eL = new THREE.Vector3(), _eR = new THREE.Vector3();
  const _poleL = new THREE.Vector3(), _poleR = new THREE.Vector3();
  const _sL = new THREE.Vector3(), _sR = new THREE.Vector3(), _chestPos = new THREE.Vector3();
  const _worldLeft = new THREE.Vector3(), _worldFwd = new THREE.Vector3(), _camSide = new THREE.Vector3();

  // ?debug=1 target axes helpers (L = cyan, R = amber)
  const isDebug = new URLSearchParams(location.search).has('debug');
  const dbg = isDebug ? {
    handL: new THREE.AxesHelper(0.14),
    elbowL: new THREE.AxesHelper(0.12),
    handR: new THREE.AxesHelper(0.14),
    elbowR: new THREE.AxesHelper(0.12),
    warnAt: 0,
  } : null;
  if (dbg) {
    dbg.handL.setColors(0x00ffff, 0x00ffff, 0xffffff);
    dbg.elbowL.setColors(0x00aaff, 0x00aaff, 0xffffff);
    dbg.handR.setColors(0xff9900, 0xff9900, 0xffffff);
    dbg.elbowR.setColors(0xff5500, 0xff5500, 0xffffff);
    scene.add(dbg.handL, dbg.elbowL, dbg.handR, dbg.elbowR);
  }

  let mode = 'waiting'; // 'waiting' | 'entering' | 'idle' | 'hidden'
  let mirrored = false;
  let animT = 0;
  let animPaused = false;
  let riseFired = false;
  let enteredFired = false;
  let skipFade = 1;
  let w = 0, h = 0;

  function resize() {
    w = root.clientWidth || innerWidth;
    h = root.clientHeight || innerHeight;
    shot = narrow() ? SHOTS[1] : SHOTS[0];
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    lens(camera, shot, w, h);
    back.material.uniforms.uView.value.set(w, h);
    back.material.uniforms.uFocus.value.set(narrow() ? 0.7 : 0.66, 0.36);
    grade.uniforms.uRes.value.set(w, h);
    sparks.material.uniforms.uPx.value = renderer.getPixelRatio() * Math.min(h, 1200) / 400;
    glints.material.uniforms.uPx.value = sparks.material.uniforms.uPx.value;
    glints.material.uniforms.uTan.value = Math.tan((camera.fov * Math.PI) / 360);
    glints.material.uniforms.uAspect.value = camera.aspect;
    bloom.resolution.set(w / 2, h / 2);
  }

  const onMove = (e) => {
    pointer.x = (e.clientX / innerWidth) * 2 - 1;
    pointer.y = -((e.clientY / innerHeight) * 2 - 1);
    pointer.at = performance.now();
    // Detect pointer moving over robot's side of the viewport (outside text column & dev panel)
    if (!e.target.closest?.('.first main') && !e.target.closest?.('#anim-dev') && pointer.x > -0.15) {
      pointerOverRobotAt = pointer.at;
    }
  };
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerdown', onMove, { passive: true });
  addEventListener('deviceorientation', (e) => {
    if (e.gamma == null || performance.now() - pointer.at < 2500) return;
    pointer.tx = THREE.MathUtils.clamp(e.gamma / 30, -1, 1);
    pointer.ty = THREE.MathUtils.clamp((45 - e.beta) / 30, -1, 1);
    pointer.tiltAt = performance.now();
  });

  // Skip entrance smoothly on click or keypress
  let entranceWasSkipped = false;
  const skipEntranceNow = () => {
    if (mode !== 'entering') return;
    animT = ENTRANCE.riseEnd;
    mode = 'idle';
    if (!riseFired) { riseFired = true; opts.onRiseStart?.(); }
    if (!enteredFired) { enteredFired = true; opts.onEntered?.(); }
  };
  addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('#anim-dev')) return;
    if (mode === 'entering') skipEntranceNow();
    else if (motionState.active) abortMotion();
  }, { passive: true });
  addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || ['Alt', 'Control', 'Shift', 'Meta', 'Tab', 'CapsLock'].includes(e.key)) return;
    if (mode === 'entering') skipEntranceNow();
  });
  addEventListener('scroll', () => { if (motionState.active && scrollY > 40) abortMotion(); }, { passive: true });

  // Compute world-space bottom ledge Y and hand-target Y (HAND_ABOVE_EDGE_PX above bottom edge)
  function computeLedgeY() {
    _unproj.copy(aim).project(camera);
    const ndcZ = _unproj.z;
    _unproj.set(0, -1, ndcZ).unproject(camera);
    const bottomY = _unproj.y;
    const handNdcY = -1 + 2 * (ENTRANCE.HAND_ABOVE_EDGE_PX / Math.max(1, h));
    _unproj.set(0, handNdcY, ndcZ).unproject(camera);
    const handY = _unproj.y;
    return { y: bottomY, handY };
  }

  function curlFingers(side, amount) {
    for (const chain of fingerChains[side]) {
      chain.forEach((f, idx) => {
        const c = amount * f.var * (0.45 + idx * 0.28);
        addPoseDelta(f.key, 0, 0, side === 'left' ? -c : c);
      });
    }
  }

  function curlFingersPerChain(side, amounts) {
    fingerChains[side].forEach((chain, ci) => {
      const amt = amounts[ci] ?? 0;
      if (amt <= 0.001) return;
      chain.forEach((f, idx) => {
        const c = amt * f.var * (0.45 + idx * 0.28);
        addPoseDelta(f.key, 0, 0, side === 'left' ? -c : c);
      });
    });
  }

  function orientPalmUp(handB, midB, offsetQ, fwdWorld, blend) {
    if (!handB || !midB || blend <= 0.001) return;
    const _m = _ik.m || (_ik.m = new THREE.Matrix4());
    const _qW = _ik.qA;
    const _qP = _ik.qB;
    // Invert up-axis relative to orientHandOnLedge so palm faces UP instead of down onto ledge
    const _down = _ik.pC.set(0, -1, 0);
    const _right = _ik.pA.crossVectors(_down, fwdWorld).normalize();
    const _up = _ik.pB.crossVectors(fwdWorld, _right).normalize();
    _m.makeBasis(_right, _up, fwdWorld);
    _qW.setFromRotationMatrix(_m).multiply(offsetQ);
    if (handB.parent) {
      handB.parent.updateWorldMatrix(true, false);
      handB.parent.getWorldQuaternion(_qP).invert();
      _qW.premultiply(_qP);
    }
    handB.quaternion.slerp(_qW, clamp01(blend));
  }

  function clampTargetToSafeRegion(worldPt, ledgeY) {
    // Keep hand above bottom ledge and clear of .first main text column
    if (worldPt.y < ledgeY + 0.10) worldPt.y = ledgeY + 0.10;
    const textEl = document.querySelector('.first main');
    if (!textEl || !w || !h) return worldPt;
    const r = textEl.getBoundingClientRect();
    _unproj.copy(worldPt).project(camera);
    const ndcZ = _unproj.z;
    if (r.right < w * 0.68) {
      // Desktop side-by-side: keep on robot's right half of frame
      const minNdcX = (r.right / w) * 2 - 1 + 0.06;
      if (_unproj.x < minNdcX) _unproj.x = minNdcX;
      if (_unproj.x > 0.90) _unproj.x = 0.90;
    } else if (r.top > h * 0.35) {
      // Mobile stacked: keep above text block
      const minNdcY = (1 - r.top / h) * 2 - 1 + 0.06;
      if (_unproj.y < minNdcY) _unproj.y = minNdcY;
    }
    _unproj.set(_unproj.x, THREE.MathUtils.clamp(_unproj.y, -0.82, 0.85), ndcZ).unproject(camera);
    worldPt.copy(_unproj);
    return worldPt;
  }

  function playMotionSound(kind) {
    const s = opts.sound?.();
    if (!s || s.muted || !s.ctx || s.ctx.state !== 'running') return;
    try {
      const now = s.ctx.currentTime;
      const osc = s.ctx.createOscillator();
      const gain = s.ctx.createGain();
      if (kind === 'tick') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1180, now);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.055);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.065);
        osc.connect(gain).connect(s.roarBus);
        osc.start(now); osc.stop(now + 0.07);
      } else if (kind === 'powerup') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(55, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.45);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.11, now + 0.12);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.50);
        osc.connect(gain).connect(s.roarBus);
        osc.start(now); osc.stop(now + 0.52);
      } else if (kind === 'powerdown') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 1.4);
        gain.gain.setValueAtTime(0.07, now);
        gain.gain.exponentialRampToValueAtTime(0.0005, now + 1.45);
        osc.connect(gain).connect(s.roarBus);
        osc.start(now); osc.stop(now + 1.48);
      }
    } catch {}
  }

  // ---- Idle Motion Scheduler State ----
  let mSeed = 4241;
  const mRand = () => { mSeed = (mSeed * 16807) % 2147483647; return (mSeed - 1) / 2147483646; };
  let schedulerEnabled = true;
  let pointerOverRobotAt = -1e9;
  const motionState = {
    active: null,   // 'A' | 'B' | 'C' | 'D' | null
    t: 0,
    dur: 0,
    weight: 0,
    prevWeight: 0,
    aborting: false,
    armed: false,
    nextAt: 0,
    last: null,
    firstMotion: true,
    lastCAt: -1e9,
    soundMask: 0,
    flickerMask: 0,
    nudgeX: 0,
    nudgeY: 0,
  };
  let idleRefQ = null; // stored pure-idle quaternions for drift check
  let entranceSpeed = 1.0;
  let entranceAllowCallbacks = true;
  let checkDriftOnIdle = false;

  function pickNextMotion(curTime) {
    const cAllowed = MOTIONS.C.enabled && !motionState.firstMotion && (curTime - motionState.lastCAt) >= MOTIONS.C.cooldown;
    const pool = ['B', 'C', 'D'].filter((k) => {
      if (!MOTIONS[k].enabled) return false;
      if (k === 'C' && !cAllowed) return false;
      return k !== motionState.last;
    });
    const list = pool.length ? pool : ['B', 'D'].filter((k) => MOTIONS[k].enabled);
    if (!list.length) return;
    const id = list[Math.floor(mRand() * list.length)];
    triggerMotion(id, curTime);
  }

  function triggerMotion(id, curTime = 0) {
    if (!MOTIONS[id] || !MOTIONS[id].enabled) return;
    motionState.active = id;
    motionState.t = 0;
    motionState.dur = MOTIONS[id].duration;
    motionState.weight = 0;
    motionState.aborting = false;
    motionState.last = id;
    motionState.firstMotion = false;
    if (id === 'C') motionState.lastCAt = curTime;
    motionState.soundMask = 0;
    motionState.flickerMask = 0;
    motionState.nudgeX = 0;
    motionState.nudgeY = 0;
  }

  function abortMotion() {
    if (motionState.active) motionState.aborting = true;
  }

  // Optional ?anim=1 dev panel for triggering motions & toggling scheduler
  const isAnimDev = new URLSearchParams(location.search).get('anim') === '1';
  let animStatusEl = null;
  if (isAnimDev) {
    const box = document.createElement('div');
    box.id = 'anim-dev';
    box.style.cssText = 'position:fixed;top:14px;right:14px;z-index:9999;display:flex;flex-direction:column;gap:6px;padding:10px;background:rgba(5,10,20,0.86);border:1px solid rgba(92,200,255,0.45);border-radius:8px;font:12px/1.2 monospace;color:#dff4ff;backdrop-filter:blur(6px)';
    const mkBtn = (label, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = 'padding:5px 9px;background:rgba(47,123,255,0.22);color:#dff4ff;border:1px solid rgba(92,200,255,0.5);border-radius:4px;cursor:pointer;text-align:left;font:inherit';
      b.onclick = onClick;
      return b;
    };
    const runDevMotion = (id) => {
      if (mode === 'entering') skipEntranceNow();
      if (mode === 'idle') triggerMotion(id, time);
    };
    box.append(
      mkBtn('B: Power Loss', () => runDevMotion('B')),
      mkBtn('C: Shutdown', () => runDevMotion('C')),
      mkBtn('D: Notice', () => runDevMotion('D')),
    );
    const schedBtn = mkBtn('Scheduler: ON', () => {
      schedulerEnabled = !schedulerEnabled;
      schedBtn.textContent = `Scheduler: ${schedulerEnabled ? 'ON' : 'OFF'}`;
      if (!schedulerEnabled && motionState.active) abortMotion();
    });
    animStatusEl = document.createElement('div');
    animStatusEl.style.cssText = 'font-size:11px;color:#80e0ff;margin-top:2px';
    animStatusEl.textContent = 'state: waiting';
    box.append(schedBtn, animStatusEl);
    document.body.appendChild(box);
  }

  function place(time, dt, first) {
    const now = performance.now();
    let tx = pointer.x, ty = pointer.y;
    if (now - pointer.at > 4000) {
      if (pointer.tiltAt && now - pointer.tiltAt < 1500) { tx = pointer.tx; ty = pointer.ty; }
      else { tx = Math.sin(time * 0.12) * 0.6 + 0.15; ty = Math.sin(time * 0.075 + 1.3) * 0.35; }
    }

    // Update camera first so ledgeY is exact
    spring(par, reduced ? 0 : tx * 0.05, 1.2, dt);
    spring(parY, reduced ? 0 : ty * 0.025, 1.2, dt);

    camera.position.set(
      aim.x + shot.cam[0] * shot.dist,
      aim.y + shot.cam[1] * shot.dist + parY.x,
      aim.z + shot.cam[2] * shot.dist - par.x,
    );
    camera.lookAt(aim);

    const want = mirrored ? MIRROR_SHIFT[shot.name] : shot.shift;
    if (!shift.ready || first) { shift.x = want[0]; shift.y = want[1]; shift.ready = true; }
    const ks = 1 - Math.exp(-dt * 2.2);
    shift.x += (want[0] - shift.x) * ks;
    shift.y += (want[1] - shift.y) * ks;
    camera.setViewOffset(w, h, -shift.x * w + motionState.nudgeX, -shift.y * h + motionState.nudgeY, w, h);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    // Position depth-only ledge occluder just below the window's bottom edge
    const ledge = computeLedgeY();
    const viewDir = new THREE.Vector3().subVectors(camera.position, aim).setY(0).normalize();
    const rightDir = new THREE.Vector3().crossVectors(UP, viewDir).normalize();
    occluder.position.set(aim.x, ledge.y - 4.0, aim.z).addScaledVector(viewDir, 0.45);
    occluder.quaternion.copy(camera.quaternion);
    occluder.visible = mode !== 'hidden';

    // Advance entrance timeline
    if (mode === 'entering' && !animPaused) {
      if (reduced) {
        animT = ENTRANCE.riseEnd;
        skipFade = Math.min(1, skipFade + dt / 0.4);
        if (skipFade >= 1) {
          mode = 'idle';
          if (entranceAllowCallbacks && !riseFired) { riseFired = true; opts.onRiseStart?.(); }
          if (entranceAllowCallbacks && !enteredFired) { enteredFired = true; opts.onEntered?.(); }
        }
      } else {
        animT += dt * entranceSpeed;
        if (animT >= ENTRANCE.lookEnd && entranceAllowCallbacks && !riseFired) {
          riseFired = true;
          opts.onRiseStart?.();
        }
        if (animT >= ENTRANCE.riseEnd) {
          animT = ENTRANCE.riseEnd;
          mode = 'idle';
          if (entranceAllowCallbacks && !enteredFired) { enteredFired = true; opts.onEntered?.(); }
          if (!entranceAllowCallbacks) {
            checkDriftOnIdle = true;
            const [gMin, gMax] = MOTIONS.gap;
            motionState.nextAt = time + gMin + mRand() * (gMax - gMin);
          }
        }
      }
    }

    // ---- Evaluate Robot Pose & IK ----
    resetToBindPose();
    model.visible = mode !== 'waiting' && mode !== 'hidden';

    let glowPower = 1.0;
    const roar = Math.min(1, (opts.roarLevel ? opts.roarLevel() : 0) * 3.2);

    if (mode === 'entering' || mode === 'idle') {
      const t = mode === 'idle' ? ENTRANCE.riseEnd : animT;
      const e = ENTRANCE;

      // Base world position & camera-facing angle
      const hiddenY = ledge.y - 0.38;
      const peekY = ledge.y - 0.06 + e.peekHeight;
      const finalY = aim.y + e.finalOffsetY;
      const camYaw = Math.atan2(camera.position.x - aim.x, camera.position.z - aim.z);
      const fwdAngle = Math.atan2(rigMetrics.forwardLocal.x, rigMetrics.forwardLocal.z);
      const faceUserRotY = (camYaw - fwdAngle) + e.faceUserOffset;

      let bodyY = hiddenY;
      let bodyRotY = faceUserRotY;
      let visorLevel = 0.0;
      let coreLevel = 0.0;
      let ikBlendL = 0.0, ikBlendR = 0.0;
      let handLiftL = 0.0, handLiftR = 0.0;
      let fingerCurl = 0.0;

      if (t < e.gripEnd) {
        // 0.0–0.9 s: Grip — fingertips appear, hands slap onto ledge
        const k = seg(t, 0.0, e.gripEnd);
        const slap = easeOutBack(seg(t, 0.25, e.gripEnd), 1.4);
        bodyY = hiddenY;
        ikBlendL = ikBlendR = 1.0;
        handLiftL = (1 - slap) * 0.14 - 0.04;
        handLiftR = (1 - slap) * 0.14 - 0.04;
        fingerCurl = easeOutCubic(k) * 0.95;
        visorLevel = 0.0;
        coreLevel = 0.0;
      } else if (t < e.peekEnd) {
        // 0.9–2.2 s: Peek — head rises slowly, visor flickers on
        const k = easeInOutCubic(seg(t, e.gripEnd, e.peekEnd));
        bodyY = THREE.MathUtils.lerp(hiddenY, peekY, k);
        ikBlendL = ikBlendR = 1.0;
        fingerCurl = 0.95;
        pose('peek', {}, k);
        const flick = t < e.gripEnd + 0.55 ? (Math.sin(t * 58) > 0.1 ? 0.65 : 0.08) : 1.0;
        visorLevel = easeOutCubic(seg(t, e.gripEnd + 0.05, e.peekEnd - 0.1)) * flick;
        coreLevel = 0.1 * k;
      } else if (t < e.lookEnd) {
        // 2.2–4.6 s: Look around — neck leads, head follows ~0.11s later
        const lk = seg(t, e.peekEnd, e.lookEnd);
        bodyY = peekY + Math.sin(lk * Math.PI * 2) * 0.012;
        ikBlendL = ikBlendR = 1.0;
        fingerCurl = 0.95;
        pose('peek', {}, 1.0);

        const lookCurve = (u) => {
          // 0..0.28 left -> 0.28..0.48 hold -> 0.48..0.76 right overshoot -> 0.76..0.88 hold -> 0.88..1.0 quick left check
          if (u < 0.28) return easeInOutCubic(u / 0.28) * -0.42;
          if (u < 0.48) return -0.42;
          if (u < 0.76) return -0.42 + easeOutBack((u - 0.48) / 0.28, 1.3) * 0.86;
          if (u < 0.88) return 0.44;
          return 0.44 - easeInOutCubic((u - 0.88) / 0.12) * 0.68;
        };
        const neckYaw = lookCurve(lk);
        const headYaw = lookCurve(clamp01(lk - 0.045)); // ~110ms lag
        const breath = Math.sin(t * 2.4) * 0.02;

        addPoseDelta('spine1', breath, 0, 0);
        addPoseDelta('leftShoulder', 0, 0, -breath * 0.8);
        addPoseDelta('rightShoulder', 0, 0, breath * 0.8);
        addPoseDelta('neck', 0.04, neckYaw * 0.55, 0);
        addPoseDelta('head', 0.06, headYaw * 0.65, headYaw * 0.12);

        visorLevel = 1.0 + Math.abs(lookCurve(clamp01(lk + 0.03)) - neckYaw) * 0.6;
        coreLevel = 0.25 + 0.1 * Math.sin(t * 2.4);
      } else if (t < e.riseEnd) {
        // 4.6–7.2 s: Very smooth, weighty rise from peek -> straight user-facing looming pose
        const rk = seg(t, e.lookEnd, e.riseEnd);
        const riseEase = smootherstep(rk);
        bodyY = THREE.MathUtils.lerp(peekY, finalY, riseEase);
        bodyRotY = faceUserRotY;

        // Smoothly interpolate pose from 'peek' -> 'looming' (no jump at t=4.6s)
        blendPoses('peek', 'looming', riseEase);

        // Gently finish look-around residual yaw so neck/head settle smoothly to 0
        const lookFade = 1.0 - smootherstep(seg(rk, 0.0, 0.45));
        addPoseDelta('neck', 0.04 * lookFade, -0.132 * lookFade, 0);
        addPoseDelta('head', 0.06 * lookFade, -0.156 * lookFade, -0.029 * lookFade);

        // Right hand releases smoothly first, then left hand
        ikBlendR = 1.0 - smootherstep(seg(t, e.lookEnd + 0.35, e.lookEnd + 1.75));
        ikBlendL = 1.0 - smootherstep(seg(t, e.lookEnd + 0.70, e.lookEnd + 2.15));
        fingerCurl = 0.95 * (1.0 - smootherstep(seg(t, e.lookEnd + 0.35, e.lookEnd + 1.85)));
        visorLevel = 1.0;
        coreLevel = THREE.MathUtils.lerp(0.25, 1.0, riseEase);
      } else {
        // Idle: straight head & chest facing user, damped pointer-follow + gentle breathing
        const yawT = THREE.MathUtils.clamp(tx * 0.55, -0.45, 0.45) * LOOK.yaw;
        const pitchT = -ty * LOOK.pitch * 0.75;
        const om = reduced ? 1.1 : 1.8;
        spring(yaw, yawT, om, dt);
        spring(pitch, pitchT, om, dt);

        bodyY = finalY + (reduced ? 0 : Math.sin(time * 0.95) * 0.010);
        bodyRotY = faceUserRotY;
        pose('looming', {}, 1.0);

        const breath = reduced ? 0 : Math.sin(time * 0.85) * 0.018;
        addPoseDelta('spine1', breath, 0, 0);
        addPoseDelta('chest', breath * 0.5, yaw.x * 0.16, 0);
        addPoseDelta('neck', pitch.x * 0.35, yaw.x * 0.35, 0);
        addPoseDelta('head', pitch.x * 0.55, yaw.x * 0.55, 0);
        visorLevel = 1.0 + (reduced ? 0 : Math.sin(time * 1.6) * 0.08);
        coreLevel = 1.0 + (reduced ? 0 : Math.sin(time * 1.6 + 0.6) * 0.10);
      }

      // ---- Advance Idle Motion Scheduler ----
      const panelOpen = document.documentElement.classList.contains('panel-open');
      const canRunScheduler = mode === 'idle' && !entranceWasSkipped && !reduced && !document.hidden && !mirrored && !panelOpen;
      if (mode === 'idle' && enteredFired && !motionState.armed && !entranceWasSkipped) {
        motionState.armed = true;
        motionState.nextAt = time + MOTIONS.startDelay;
      }
      if (motionState.active && (!canRunScheduler && (reduced || mirrored || panelOpen || document.hidden || mode !== 'idle'))) {
        motionState.aborting = true;
      }
      if (schedulerEnabled && canRunScheduler && !motionState.active && motionState.armed) {
        const ptrBlocking = (now - pointerOverRobotAt) < MOTIONS.pointerPause * 1000;
        if (!ptrBlocking && time >= motionState.nextAt) {
          pickNextMotion(time);
        }
      }
      if (animStatusEl) {
        if (motionState.active) {
          animStatusEl.textContent = `play ${motionState.active} ${motionState.t.toFixed(1)}/${motionState.dur.toFixed(1)}s`;
        } else if (mode !== 'idle') {
          animStatusEl.textContent = `mode: ${mode}`;
        } else if (!schedulerEnabled) {
          animStatusEl.textContent = 'idle (sched off)';
        } else if (motionState.armed) {
          const rem = Math.max(0, motionState.nextAt - time);
          animStatusEl.textContent = `idle | next ${rem.toFixed(1)}s`;
        }
      }

      motionState.prevWeight = motionState.weight;
      motionState.nudgeX *= Math.exp(-dt * 18);
      motionState.nudgeY *= Math.exp(-dt * 18);

      let activeMotion = null;
      let mW = 0, mT = 0, mDur = 1;
      if (motionState.active && mode === 'idle') {
        motionState.t += dt;
        mT = motionState.t;
        mDur = motionState.dur;
        if (motionState.aborting || mT >= mDur - MOTIONS.blendOut) {
          motionState.weight = Math.max(0, motionState.weight - dt / MOTIONS.blendOut);
        } else {
          motionState.weight = Math.min(1, motionState.weight + dt / MOTIONS.blendIn);
        }
        mW = smootherstep(motionState.weight);
        if (mW > 0.001) {
          activeMotion = motionState.active;
        } else if (motionState.aborting || mT >= mDur) {
          motionState.active = null;
          motionState.aborting = false;
          motionState.weight = 0;
          const [gMin, gMax] = MOTIONS.gap;
          motionState.nextAt = time + gMin + mRand() * (gMax - gMin);
        }
      }

      // Pre-IK spine / shoulder / neck / head / core / visor layers for active motion
      let mVisorMult = 1.0;
      let mVisorBoost = 0.0;
      let mCoreMult = 1.0;
      let mBodyHide = false;
      if (activeMotion === 'B') {
        // Chest power loss & tap: stutter -> core off (visor 30%) -> confused look -> 2 chest taps -> stuttering ignition (1.2x overshoot) -> relieved drop
        if (mT < 0.55) {
          const s = seg(mT, 0.0, 0.55);
          mCoreMult = (s < 0.22 || (s > 0.36 && s < 0.56)) ? 0.15 : 0.85;
        } else if (mT < 0.95) {
          mCoreMult = 1.0 - easeOutCubic(seg(mT, 0.55, 0.95));
        } else if (mT < 4.25) {
          mCoreMult = 0.0;
        } else if (mT < 5.45) {
          const ig = mT - 4.25;
          if (ig < 0.14) mCoreMult = 0.75;
          else if (ig < 0.26) mCoreMult = 0.05;
          else if (ig < 0.42) mCoreMult = 0.95;
          else if (ig < 0.56) mCoreMult = 0.10;
          else if (ig < 0.85) mCoreMult = THREE.MathUtils.lerp(0.25, 1.22, easeOutCubic((ig - 0.56) / 0.29));
          else mCoreMult = THREE.MathUtils.lerp(1.22, 1.0, smootherstep((ig - 0.85) / 0.35));
          if (!(motionState.soundMask & 1)) { motionState.soundMask |= 1; playMotionSound('powerup'); }
        }
        const visorDim = smootherstep(seg(mT, 0.4, 0.9)) * (1 - smootherstep(seg(mT, 4.5, 5.4)));
        mVisorMult = THREE.MathUtils.lerp(1.0, 0.30, visorDim * mW);

        const lookChest = smootherstep(seg(mT, 0.85, 1.45)) * (1 - smootherstep(seg(mT, 5.8, 6.8)));
        const confused = smootherstep(seg(mT, 1.15, 1.65)) * (1 - smootherstep(seg(mT, 2.25, 2.75)));
        const tapRecoil1 = Math.sin(seg(mT, 2.75, 3.05) * Math.PI) * 0.045;
        const tapRecoil2 = Math.sin(seg(mT, 3.35, 3.65) * Math.PI) * 0.045;
        const relief = Math.sin(seg(mT, 6.2, 7.6) * Math.PI) * 0.05;
        addPoseDelta('chest', (0.04 * lookChest + tapRecoil1 + tapRecoil2 + relief * 0.5) * mW, 0, 0);
        addPoseDelta('neck', 0.20 * lookChest * mW, 0, 0.08 * confused * mW);
        addPoseDelta('head', 0.28 * lookChest * mW, 0, 0.14 * confused * mW);
        addPoseDelta('leftShoulder', 0, 0, -relief * mW);
        addPoseDelta('rightShoulder', 0, 0, relief * mW);
      } else if (activeMotion === 'C') {
        // Shutdown & reboot: sputter -> core dies -> visor dies -> droop/slump -> sink with ledge grip -> 2.5s empty -> reboot
        const sd = MOTIONS.C.shutdownDur;
        const em = MOTIONS.C.emptyDur;
        if (mT < 1.2) {
          mCoreMult = Math.sin(mT * 38) > 0.15 ? 0.8 : 0.1;
          mVisorMult = Math.sin(mT * 31) > 0.0 ? 0.85 : 0.25;
        } else if (mT < 1.7) {
          mCoreMult = 1.0 - easeOutCubic(seg(mT, 1.2, 1.7));
          mVisorMult = 0.75;
        } else if (mT < 2.2) {
          mCoreMult = 0.0;
          mVisorMult = 1.0 - easeOutCubic(seg(mT, 1.7, 2.2));
        } else {
          mCoreMult = 0.0;
          mVisorMult = 0.0;
        }
        if (mT >= 0.1 && !(motionState.soundMask & 1)) { motionState.soundMask |= 1; playMotionSound('powerdown'); }

        const slump = smootherstep(seg(mT, 0.5, 1.5));
        const fallBack = seg(mT, 1.35, sd);
        const fallAccel = fallBack * fallBack; // gravity-like acceleration falling backwards
        bodyY = THREE.MathUtils.lerp(finalY, hiddenY - 0.18, fallAccel);
        addPoseDelta('spine1', (0.08 * slump - 0.42 * fallAccel), 0, 0);
        addPoseDelta('chest', (0.10 * slump - 0.30 * fallAccel), 0, 0);
        addPoseDelta('leftShoulder', -0.08 * fallAccel, 0, -0.14 * slump);
        addPoseDelta('rightShoulder', -0.08 * fallAccel, 0, 0.14 * slump);
        addPoseDelta('neck', (0.22 * slump - 0.24 * fallAccel), 0, 0);
        addPoseDelta('head', (0.28 * slump - 0.20 * fallAccel), 0, 0);
        if (mT >= sd && mT < sd + em) {
          mBodyHide = true;
        }
        if (mT >= sd + em) {
          // Trigger replay entrance (no one-time callbacks)
          motionState.active = null;
          motionState.weight = 0;
          motionState.aborting = false;
          playEntrance({ skipIntro: false, speed: MOTIONS.C.rebootSpeed, allowCallbacks: false });
        }
      } else if (activeMotion === 'D') {
        // Notices the visitor: neck turns toward camera first, head 0.1s later (clamped +/-55 deg), visor brightens, hold 1s, 8 deg tilt + nod
        const maxRad = THREE.MathUtils.degToRad(MOTIONS.D.maxHeadDeg);
        const turnIn = smootherstep(seg(mT, 0.0, 0.95));
        const turnOut = smootherstep(seg(mT, 3.05, 3.95));
        const neckTurn = turnIn * (1 - turnOut);
        const headTurn = smootherstep(seg(mT, 0.10, 1.05)) * (1 - smootherstep(seg(mT, 3.15, 4.0)));
        const targetYaw = THREE.MathUtils.clamp(0.18, -maxRad, maxRad);
        const curious = smootherstep(seg(mT, 2.05, 2.45)) * (1 - smootherstep(seg(mT, 2.85, 3.35)));
        const tiltRad = THREE.MathUtils.degToRad(MOTIONS.D.curiousTiltDeg) * curious;
        const nod = Math.sin(seg(mT, 2.45, 2.95) * Math.PI) * 0.09;
        addPoseDelta('neck', (0.04 * neckTurn) * mW, (targetYaw * 0.42 * neckTurn) * mW, 0);
        addPoseDelta('head', (0.04 * headTurn + nod) * mW, (targetYaw * 0.58 * headTurn) * mW, tiltRad * mW);
        mVisorBoost = MOTIONS.D.visorBoost * headTurn * mW;
      }
      visorLevel = visorLevel * mVisorMult + mVisorBoost;
      if (mBodyHide) model.visible = false;

      const bodyX = aim.x + THREE.MathUtils.lerp(0.05, e.finalOffsetX, seg(t, e.lookEnd, e.riseEnd));
      robotWrap.position.set(bodyX, bodyY, aim.z);
      robotWrap.rotation.set(0, bodyRotY, 0);
      robotWrap.updateMatrixWorld(true);

      // Compute current world-space left-side & forward directions from detected rig axes
      _worldLeft.copy(rigMetrics.leftDirLocal).applyQuaternion(robotWrap.quaternion).setY(0).normalize();
      if (rigMetrics.swapLR) _worldLeft.negate();
      _worldFwd.copy(rigMetrics.forwardLocal).applyQuaternion(robotWrap.quaternion).setY(0).normalize();
      if (rigMetrics.flipFwd) _worldFwd.negate();

      // Update shoulder world positions after spine/torso pose
      bLArm.updateWorldMatrix(true, false);
      bRArm.updateWorldMatrix(true, false);
      chestBone.updateWorldMatrix(true, false);
      bLArm.getWorldPosition(_sL);
      bRArm.getWorldPosition(_sR);
      chestBone.getWorldPosition(_chestPos);

      // World-space arm aiming (replaces all Euler arm poses)
      const isGripPhase = t < e.riseEnd && (ikBlendL > 0.001 || ikBlendR > 0.001);
      const idleArmWeight = t >= e.lookEnd ? smootherstep(seg(t, e.lookEnd + 0.35, e.riseEnd)) : 0;

      // Compute resting looming hand targets relative to each shoulder (never crossing midline)
      const armSway = (!reduced && mode === 'idle') ? Math.sin(time * 0.45) * 0.035 : 0;
      const fwdArm = mirrored ? -(0.16 + armSway) : (0.16 + armSway);
      const loomL = new THREE.Vector3().copy(_sL)
        .addScaledVector(_worldLeft, 0.08)
        .addScaledVector(_worldFwd, fwdArm)
        .addScaledVector(UP, -0.44);
      const loomR = new THREE.Vector3().copy(_sR)
        .addScaledVector(_worldLeft, -0.08)
        .addScaledVector(_worldFwd, fwdArm)
        .addScaledVector(UP, -0.44);

      if (isGripPhase) {
        // Ledge targets at shoulder width or narrower, sitting HAND_ABOVE_EDGE_PX above bottom edge
        _camSide.copy(viewDir).normalize();
        const ledgeFwd = _worldFwd.clone().lerp(_camSide, 0.45).normalize();
        const halfShoulder = _sL.distanceTo(_sR) * 0.5 * e.handSpreadScale;

        _tL.copy(_chestPos).setY(ledge.handY + handLiftL)
          .addScaledVector(_worldLeft, halfShoulder)
          .addScaledVector(ledgeFwd, e.handDepthZ);
        _tR.copy(_chestPos).setY(ledge.handY + handLiftR)
          .addScaledVector(_worldLeft, -halfShoulder)
          .addScaledVector(ledgeFwd, e.handDepthZ);

        // Enforce midline guard: left hand stays on left side (+_worldLeft), right on right (-_worldLeft)
        const dMidL = tmpV.subVectors(_tL, _chestPos).dot(_worldLeft);
        if (dMidL < 0.06) _tL.addScaledVector(_worldLeft, 0.06 - dMidL);
        const dMidR = tmpV.subVectors(_tR, _chestPos).dot(_worldLeft);
        if (dMidR > -0.06) _tR.addScaledVector(_worldLeft, -0.06 - dMidR);

        // Blend toward resting looming pose as hands release
        if (idleArmWeight > 0) {
          _tL.lerp(loomL, 1 - ikBlendL);
          _tR.lerp(loomR, 1 - ikBlendR);
        }
      } else {
        _tL.copy(loomL);
        _tR.copy(loomR);

        // Capture pure-idle bone reference when no motion is active (for drift verification)
        if (!activeMotion && mode === 'idle' && !idleRefQ) {
          idleRefQ = {};
          for (const k of Object.keys(rawBones)) idleRefQ[k] = rawBones[k].quaternion.clone();
        }
      }

      // ---- World-space Arm Targets for Idle Motions ----
      let motionCurlL = null, motionCurlR = null;

      if (activeMotion === 'B') {
        // Right hand lifts to chest core socket and taps twice, stopping 1 cm before armour surface
        const lift = smootherstep(seg(mT, 1.85, 2.55)) * (1 - smootherstep(seg(mT, 3.85, 4.95)));
        if (lift > 0.001) {
          chestBone.updateWorldMatrix(true, false);
          const socketW = chestBone.localToWorld(coreSocketLocal.clone());
          const normW = coreNormalLocal.clone().applyQuaternion(chestBone.getWorldQuaternion(new THREE.Quaternion())).normalize();
          const tap1 = Math.sin(seg(mT, 2.65, 2.98) * Math.PI);
          const tap2 = Math.sin(seg(mT, 3.25, 3.58) * Math.PI);
          const standOff = THREE.MathUtils.lerp(0.09, MOTIONS.B.tapStandOff, Math.max(tap1, tap2));
          const tapTargetR = socketW.addScaledVector(normW, standOff);
          clampTargetToSafeRegion(tapTargetR, ledge.y);
          _tR.lerp(tapTargetR, lift * mW);
          motionCurlR = [0.65 * lift * mW, 0.12 * lift * mW, 0.78 * lift * mW, 0.85 * lift * mW, 0.85 * lift * mW];
        }
      }

      // Pole vectors point outward (away from torso) and forward when mirrored
      const fwdPole = mirrored ? 0.55 : -0.55;
      _poleL.copy(_worldLeft).multiplyScalar(0.85).addScaledVector(_worldFwd, fwdPole).addScaledVector(UP, -0.25).normalize();
      _poleR.copy(_worldLeft).multiplyScalar(-0.85).addScaledVector(_worldFwd, fwdPole).addScaledVector(UP, -0.25).normalize();

      computeElbowTarget(_sL, _tL, rigMetrics.L1_L, rigMetrics.L2_L, _poleL, _eL);
      computeElbowTarget(_sR, _tR, rigMetrics.L1_R, rigMetrics.L2_R, _poleR, _eR);

      // Aim upper arm -> elbow target, forearm -> hand target (from shoulder down)
      aimBone(bLArm, bLFore, _eL, 1.0);
      aimBone(bLFore, bLHand, _tL, 1.0);
      aimBone(bRArm, bRFore, _eR, 1.0);
      aimBone(bRFore, bRHand, _tR, 1.0);

      // Orient wrists so palms face down onto ledge (entrance)
      if (ikBlendL > 0.001) {
        orientHandOnLedge(bLHand, bLMid, handOffsetL, _worldFwd, UP, ikBlendL);
        curlFingers('left', fingerCurl * ikBlendL);
      }
      if (ikBlendR > 0.001) {
        orientHandOnLedge(bRHand, bRMid, handOffsetR, _worldFwd, UP, ikBlendR);
        curlFingers('right', fingerCurl * ikBlendR);
      }
      if (motionCurlL) curlFingersPerChain('left', motionCurlL);
      if (motionCurlR) curlFingersPerChain('right', motionCurlR);
      if (motionCurlL) curlFingersPerChain('left', motionCurlL);
      if (motionCurlR) curlFingersPerChain('right', motionCurlR);

      // End-of-motion (or post-reboot) bone drift check (< 0.5 deg)
      if (((motionState.prevWeight > 0 && motionState.weight === 0) || checkDriftOnIdle) && idleRefQ) {
        checkDriftOnIdle = false;
        let maxDeg = 0, maxName = '';
        for (const k of Object.keys(BONES)) {
          const b = getBone(k);
          const rk = b && idleRefQ[stripColons(b.name)];
          if (b && rk) {
            const ang = THREE.MathUtils.radToDeg(b.quaternion.angleTo(rk));
            if (ang > maxDeg) { maxDeg = ang; maxName = k; }
          }
        }
        if (maxDeg > MOTIONS.driftWarnDeg) {
          console.warn(`[idle motion] bone drift ${maxDeg.toFixed(2)}° on ${maxName}`);
        }
      }

      // ?debug=1 helpers & per-frame sanity checks
      if (dbg) {
        dbg.handL.position.copy(_tL);
        dbg.elbowL.position.copy(_eL);
        dbg.handR.position.copy(_tR);
        dbg.elbowR.position.copy(_eR);

        const nowMs = performance.now();
        if (nowMs - dbg.warnAt > 500) {
          const pHL = bLHand.getWorldPosition(_ik.pA);
          const pHR = bRHand.getWorldPosition(_ik.pB);
          const pEL = bLFore.getWorldPosition(_ik.pC);
          const pER = bRFore.getWorldPosition(tmpV);
          const errs = [];
          if (pHL.clone().sub(_chestPos).dot(_worldLeft) < 0) errs.push('Left hand crossed midline');
          if (pHR.clone().sub(_chestPos).dot(_worldLeft) > 0) errs.push('Right hand crossed midline');
          const curL1L = _sL.distanceTo(pEL), curL2L = pEL.distanceTo(pHL);
          const curL1R = _sR.distanceTo(pER), curL2R = pER.distanceTo(pHR);
          if (Math.abs(curL1L - rigMetrics.L1_L) / rigMetrics.L1_L > 0.01 || Math.abs(curL2L - rigMetrics.L2_L) / rigMetrics.L2_L > 0.01) {
            errs.push('Left arm segment stretched >1%');
          }
          if (Math.abs(curL1R - rigMetrics.L1_R) / rigMetrics.L1_R > 0.01 || Math.abs(curL2R - rigMetrics.L2_R) / rigMetrics.L2_R > 0.01) {
            errs.push('Right arm segment stretched >1%');
          }
          if (t < e.lookEnd && (pHL.distanceTo(_tL) > 0.01 || pHR.distanceTo(_tR) > 0.01)) {
            errs.push(`Hand >1cm from ledge target (L:${(pHL.distanceTo(_tL)*100).toFixed(1)}cm R:${(pHR.distanceTo(_tR)*100).toFixed(1)}cm)`);
          }
          if (errs.length) {
            dbg.warnAt = nowMs;
            console.warn('[robot debug]', errs.join(' | '));
          }
        }
      }

      // Drive painted emissiveMap + recessed shader lens + short-range rim light
      let coreIntensity = 0.0;
      let surgeMix = 0.0;
      if (!CORE_ENABLED) {
        lensMesh.visible = false;
        coreLight.visible = false;
      } else {
        lensMesh.visible = model.visible;
        coreLight.visible = model.visible;
        if (reduced) {
          coreIntensity = mode === 'idle' ? 0.70 : 0.0;
        } else if (mode === 'entering' && t < e.lookEnd) {
          // Off during grip & peek
          coreIntensity = 0.0;
        } else if (mode === 'entering' && t < e.lookEnd + 0.85) {
          // Stuttering ignition on push-up: off -> flash -> off -> flash -> steady
          const ig = t - e.lookEnd;
          if (ig < 0.14) coreIntensity = 0.0;
          else if (ig < 0.24) { coreIntensity = 0.85; surgeMix = 0.4; }
          else if (ig < 0.36) coreIntensity = 0.06;
          else if (ig < 0.48) { coreIntensity = 1.10; surgeMix = 0.7; }
          else coreIntensity = THREE.MathUtils.lerp(0.2, CORE.baseBrightness, easeOutCubic((ig - 0.48) / 0.37));
        } else {
          // Base heartbeat/breathing pulse (0.55..0.85 around baseBrightness)
          const pulseWave = 0.5 + 0.5 * Math.sin(time * CORE.pulseHz * Math.PI * 2);
          const base = (0.55 + pulseWave * 0.30) * (CORE.baseBrightness / 0.72);
          const noise = (Math.sin(time * 53.0) * Math.cos(time * 29.0) + Math.sin(time * 19.0) * 0.5) * 0.09;

          // Seeded random dropouts (with frequent double-stutter) & recovery surge
          const rateMult = 1.0 + roar * 2.4;
          if (flicker.phase === 'idle' && time >= flicker.nextAt) {
            flicker.phase = 'dip1';
            flicker.t0 = time;
            flicker.dur = 0.07 + fRand() * 0.11;
            flicker.depth = CORE.flickerDepth[0] + fRand() * (CORE.flickerDepth[1] - CORE.flickerDepth[0]);
            flicker.double = fRand() < 0.58;
          }
          let flickMult = 1.0;
          const fel = time - flicker.t0;
          if (flicker.phase === 'dip1') {
            flickMult = flicker.depth;
            if (fel >= flicker.dur) {
              flicker.t0 = time;
              flicker.phase = flicker.double ? 'gap' : 'recover';
              flicker.dur = flicker.double ? (0.05 + fRand() * 0.06) : 0.18;
            }
          } else if (flicker.phase === 'gap') {
            flickMult = 0.88;
            if (fel >= flicker.dur) {
              flicker.t0 = time;
              flicker.phase = 'dip2';
              flicker.dur = 0.06 + fRand() * 0.10;
            }
          } else if (flicker.phase === 'dip2') {
            flickMult = flicker.depth * 0.8;
            if (fel >= flicker.dur) {
              flicker.t0 = time;
              flicker.phase = 'recover';
              flicker.dur = 0.20;
            }
          } else if (flicker.phase === 'recover') {
            const rk = clamp01(fel / flicker.dur);
            const surge = Math.sin(rk * Math.PI) * 0.35; // 1.35x recovery surge
            flickMult = THREE.MathUtils.lerp(flicker.depth, 1.0, easeOutCubic(rk)) + surge;
            surgeMix = Math.max(0, Math.sin(rk * Math.PI));
            if (rk >= 1) {
              flicker.phase = 'idle';
              const iv = CORE.flickerInterval;
              flicker.nextAt = time + (iv[0] + fRand() * (iv[1] - iv[0])) / rateMult;
            }
          }

          const ptrProximity = CORE.pointerBoost && pointer.x > 0.05 ? Math.min(0.14, pointer.x * 0.14) : 0.0;
          coreIntensity = Math.max(0, (base + noise + ptrProximity) * flickMult * (1.0 + roar * 1.6));
        }

        coreIntensity *= skipFade * mCoreMult;
        _coreCol.copy(coreBaseCol).lerp(coreHotCol, surgeMix * 0.65);
        lensMat.uniforms.uColor.value.copy(_coreCol);
        lensMat.uniforms.uIntensity.value = coreIntensity;
        coreLight.color.copy(_coreCol);
        coreLight.intensity = CORE.lightIntensity * coreIntensity;
      }

      for (const entry of emissiveMats) {
        entry.mat.emissiveIntensity = entry.base * CORE.emissiveStrength * coreIntensity * visorLevel;
      }
    }

    // Apply mirror matrix when nav.js mirrors the scene
    rig.matrix.identity();
    if (mirrored) {
      const n = tmpV.subVectors(camera.position, aim).setY(0).normalize().cross(UP).normalize();
      mMirror.set(
        1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0,
        -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0,
        -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0,
        0, 0, 0, 1);
      mMirror.premultiply(mTmp.makeTranslation(aim.x, aim.y, aim.z)).multiply(mTmp.makeTranslation(-aim.x, -aim.y, -aim.z));
      rig.matrix.copy(mMirror);
    }
    rig.updateMatrixWorld(true);
    updateArmSparks(time, dt, model.visible && (mode === 'idle' || (mode === 'entering' && animT > ENTRANCE.gripEnd)), roar);

    const view = new THREE.Vector3().subVectors(camera.position, aim).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(view, UP).normalize();
    rim.position.copy(aim).addScaledVector(view, -2.4).addScaledVector(right, -1.6).add(new THREE.Vector3(0, 1.8, 0));
    rim.target.position.copy(aim);
    key.position.copy(aim).addScaledVector(view, 2).addScaledVector(right, 1.4).add(new THREE.Vector3(0, 1.4, 0));
    key.target.position.copy(aim);
    sparks.material.uniforms.uCenter.value.copy(aim).add(new THREE.Vector3(0, -1.4, 0)).addScaledVector(view, -0.4);

    back.material.uniforms.uShift.value.set(-par.x * 0.5, -parY.x * 0.6);
    const ut = reduced ? 0 : time;
    back.material.uniforms.uTime.value = ut;
    sparks.material.uniforms.uTime.value = ut;
    glints.position.copy(camera.position);
    glints.quaternion.copy(camera.quaternion);
    glints.material.uniforms.uTime.value = time;
    grade.uniforms.uTime.value = ut;
  }

  resize();
  addEventListener('resize', () => { resize(); place(time, 0, false); draw(); });
  const clock = new THREE.Clock();
  let time = 0, running = true, paused = false;

  place(0, 1 / 60, true);
  composer.render();
  renderer.domElement.setAttribute('aria-hidden', 'true');
  root.appendChild(renderer.domElement);

  const io = new IntersectionObserver(([e]) => { running = e.isIntersecting; if (running) clock.getDelta(); }, { threshold: 0 });
  io.observe(opts.watch || root);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) clock.getDelta(); });

  let ema = 1 / 60, judged = 0, slow = 0;
  const born = performance.now();
  function adapt(rawDt, now) {
    ema += (rawDt - ema) * 0.08;
    if (now - born < 6000 || now - judged < 1000) return;
    judged = now;
    const prev = dprScale;
    slow = ema > 1 / 38 ? slow + 1 : 0;
    if (slow >= 3 && dprScale > 0.55) { dprScale = Math.max(0.55, dprScale * 0.8); slow = 0; }
    if (dprScale !== prev) {
      renderer.setPixelRatio(dprCap * dprScale);
      composer.setPixelRatio(dprCap * dprScale);
      resize();
    }
  }

  function draw() { composer.render(); }

  let devScrub = null;
  function frame(now) {
    requestAnimationFrame(frame);
    if (paused || !running || document.hidden) return;
    const raw = clock.getDelta();
    const dt = Math.min(raw, 0.05);
    time += dt;
    if (raw < 0.25) adapt(raw, now);
    place(time, dt, false);
    draw();
  }
  requestAnimationFrame(frame);

  function playEntrance({ skipIntro = false, speed = 1.0, allowCallbacks = true } = {}) {
    mode = 'entering';
    entranceSpeed = speed;
    entranceAllowCallbacks = allowCallbacks;
    animT = (reduced || skipIntro) ? ENTRANCE.riseEnd : 0;
    skipFade = reduced ? 0 : 1;
    riseFired = !allowCallbacks;
    if (reduced && allowCallbacks) {
      opts.onRiseStart?.();
      riseFired = true;
    }
  }
  const startEntrance = () => playEntrance({ skipIntro: false, speed: 1.0, allowCallbacks: true });

  rig.matrixAutoUpdate = false;
  renderer.compile(scene, camera);
  model.visible = false;
  place(time, 1 / 60, true);
  opts.onProgress?.(1);

  return {
    enter() {
      if (mode !== 'waiting' && mode !== 'hidden') return;
      startEntrance();
    },
    skipEntrance() {
      entranceWasSkipped = true;
      mode = 'hidden';
      enteredFired = true;
      opts.onEntered?.();
    },
    leave() { mirrored = true; mode = 'idle'; abortMotion(); },
    returnMirrored() { mirrored = true; mode = 'idle'; abortMotion(); },
    home() { mirrored = false; mode = 'idle'; },
    scene, camera, renderer, bones: rawBones, BONES, POSES, ENTRANCE, GLOW_PARTS, CORE, CORE_ENABLED, MOTIONS,
    triggerMotion, abortMotion, playEntrance,
    model, rim, key, hemi, bloom, grade, back, sparks, composer, resize, pose,
    replay: startEntrance,
    pause() { paused = true; },
    renderNow() { composer.render(); },
    resume() {
      paused = false;
      renderer.setPixelRatio(dprCap * dprScale);
      resize();
      clock.getDelta();
    },
    setTime: (t) => (time = t),
    density: () => dprCap * dprScale,
  };
}
