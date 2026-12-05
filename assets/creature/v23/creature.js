// sponge.com.ua first screen: the creature in the crimson ruins.
//
// Model: "CREATURE MONSTER 3D" by Oscar Creativo, CC BY 4.0 (Sketchfab
// 03bff460ebdc4103b42a14d56131db78), cut to what this shot ever shows and
// compressed — see sponge-creature/README.md. The attribution line on the page
// is a licence condition, not decoration.
//
// Layers, back to front: the backdrop image (blurred, slow parallax), drifting
// fog banks, the creature (its own clip + the head turned towards the
// pointer), embers. Then bloom for the glowing strokes and embers, and a
// grade pass: grain, vignette, a touch of fringing at the edges.
//
//   import { mount } from './creature.js';
//   mount(document.getElementById('root'), { models: {...}, backdrop: '...' });
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SHOTS, LOOK, headTarget, headTurner, splitClip, setClipTimes, frame as lens } from './stage-shots.js';
import { Flow } from './fluid.js';

const INK = new THREE.Color(0x0a0a0b); // the page's dusk: the bottom must land here
const FOG = new THREE.Color(0x1a0405);

// Critically damped spring towards a target; frame-rate independent.
function spring(state, target, omega, dt) {
  const x = state.x - target, v = state.v;
  const e = Math.exp(-omega * dt);
  state.x = target + (x + (v + omega * x) * dt) * e;
  state.v = (v - omega * (v + omega * x) * dt) * e;
  return state.x;
}

// ---------------------------------------------------------------- backdrop
// The image covers the screen around a focus point (the glow), so the
// phone's tall crop keeps the light instead of the left-hand rocks. It is
// sampled at a raised mip with a few taps: the lens is focused on the head,
// the ruins are metres behind it.
function backdropMesh(tex) {
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      map: { value: tex },
      uView: { value: new THREE.Vector2(1, 1) },
      uImg: { value: new THREE.Vector2(tex.image.width, tex.image.height) },
      uFocus: { value: new THREE.Vector2(0.66, 0.36) },
      uShift: { value: new THREE.Vector2() },
      uZoom: { value: 1.08 },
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
        // Slide the window towards the focus as far as the cover allows.
        vec2 lo = s * 0.5, hi = 1.0 - s * 0.5;
        vec2 c = clamp(uFocus, lo, hi) + uShift * (hi - lo);
        vec2 uv = c + (vUv - 0.5) * s;
        vec2 px = 1.0 / uImg;
        vec3 col = vec3(0.0);
        for (int i = 0; i < 6; i++) {
          float a = float(i) * 2.39996;
          col += textureLod(map, uv + vec2(cos(a), sin(a)) * px * 3.0, 1.6).rgb;
        }
        col /= 6.0;
        // The glow breathes, slower than the creature does.
        float glow = smoothstep(0.55, 0.0, distance(uv, uFocus));
        col *= 1.0 + glow * 0.12 * sin(uTime * 0.35);
        // Lower quarter into the page's dusk, so the scroll into the works is seamless.
        col = mix(col, uInk, smoothstep(0.42, 0.0, vUv.y) * 0.92);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

// ---------------------------------------------------------------- fog banks
// Two layers over the whole frame (owner, 28.10.2026: "fog — one layer
// behind it, another in front, always moving"). Each is a camera-facing plane
// re-placed every frame at its own depth and sized past the frame edges, so
// the creature stands between them: the back one between it and the ruins,
// the front one between it and the viewer. Domain-warped fbm, drifting
// sideways and churning in place at once; the front layer keeps to the lower
// part of the frame so the face stays clear.
const FOG_FRAG = /* glsl */ `
  uniform float uTime, uAlpha, uSeed, uFront, uDrift, uAspect;
  uniform vec3 uColor, uLit;
  uniform sampler2D uFlow;
  uniform vec2 uRes;
  varying vec2 vUv;
  float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float n(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x),
               mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  const mat2 ROT = mat2(0.80, -0.60, 0.60, 0.80);
  float fbm(vec2 p){
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 6; i++){
      s += a * n(p);
      p = ROT * p * 2.04 + vec2(17.1, 31.7);
      a *= 0.5;
    }
    return s;
  }
  void main() {
    vec2 sc = vec2(1.65 * uAspect, 1.65);
    vec2 p = vUv * sc + uSeed;
    float moved = 0.0;
    if (uFront > 0.5) {
      vec2 fu = gl_FragCoord.xy / uRes, o = vec2(2.0 / 128.0);
      vec2 D = texture2D(uFlow, fu).xy * 0.36
        + (texture2D(uFlow, fu + vec2(o.x, 0.0)).xy + texture2D(uFlow, fu - vec2(o.x, 0.0)).xy
         + texture2D(uFlow, fu + vec2(0.0, o.y)).xy + texture2D(uFlow, fu - vec2(0.0, o.y)).xy) * 0.16;
      float dl = length(D);
      D *= min(1.0, 0.038 / max(dl, 1e-5));
      p -= D * sc * 1.9;
      moved = length(D);
    }
    float t = uTime * uDrift;
    vec2 q = vec2(fbm(p + vec2(t * 0.55, t * 0.12)), fbm(p + vec2(-t * 0.4, 3.1 + t * 0.18)));
    float d = fbm(p + 1.85 * q + vec2(t * 1.15, -t * 0.22));
    // Fine wispy filaments so the mist never reads as flat low-res blobs.
    float wisp = fbm(p * 2.3 - 1.4 * q + vec2(t * 0.8, t * 0.35));
    float density = mix(d, d * 0.65 + wisp * 0.45, uFront);
    float back = smoothstep(0.26, 0.70, density) * mix(1.0, 0.72, smoothstep(0.22, 0.95, vUv.y));
    float front = pow(smoothstep(0.34, 0.78, density), 1.35) * smoothstep(0.66, 0.02, vUv.y);
    float a = mix(back, front, uFront) * uAlpha * (1.0 - min(0.28, moved * 2.2));
    float lightMix = smoothstep(0.18, 1.05, vUv.x * 0.7 + vUv.y * 0.45) * density;
    vec3 col = mix(uColor, uLit, lightMix);
    gl_FragColor = vec4(col, a);
  }`;

function fogLayer({ alpha, color, lit, seed, front, drift }) {
  const mat = new THREE.ShaderMaterial({
    // Depth-tested: the back layer must stay behind the creature.
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uAlpha: { value: alpha },
      uSeed: { value: seed },
      uFront: { value: front ? 1 : 0 }, uAspect: { value: 1.73 },
      uDrift: { value: drift },
      uFlow: { value: null },
      uRes: { value: new THREE.Vector2(1, 1) },
      uColor: { value: new THREE.Color(color) },
      uLit: { value: new THREE.Color(lit) },
    },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: FOG_FRAG,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  m.frustumCulled = false;
  return m;
}

// Put a layer square to the lens at a distance, covering the frame with room
// for the view offset and the pointer's drift.
const _fwd = new THREE.Vector3();
// Centred on the VISIBLE frame, not on the lens axis: the frame is shifted by
// the view offset (a third of the screen in the mirrored shot), and a layer
// hung on the axis left the far edge without fog — a bare strip on the right
// while the creature left the mirrored shot (owner, 29.10.2026).
const _right = new THREE.Vector3(), _up = new THREE.Vector3();
function hang(layer, camera, dist, sx = 0, sy = 0) {
  camera.getWorldDirection(_fwd);
  _right.setFromMatrixColumn(camera.matrixWorld, 0);
  _up.setFromMatrixColumn(camera.matrixWorld, 1);
  const hgt = 2 * dist * Math.tan((camera.fov * Math.PI) / 360);
  const wid = hgt * camera.aspect;
  layer.position.copy(camera.position).addScaledVector(_fwd, dist)
    .addScaledVector(_right, -sx * wid).addScaledVector(_up, sy * hgt);
  layer.quaternion.copy(camera.quaternion);
  layer.scale.set(wid * 1.35, hgt * 1.35, 1);
}

// ---------------------------------------------------------------- embers
// Three calibres, as the station's stars taught: a few large out-of-focus
// discs near the lens, a readable middle, dust. Only the middle flickers.
function embers(count) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3), seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = Math.random();
    const calibre = r < 0.08 ? 2 : r < 0.45 ? 1 : 0;
    pos.set([(Math.random() - 0.5) * 6, Math.random() * 3.2, (Math.random() - 0.5) * 6], i * 3);
    seed.set([Math.random(), Math.random(), Math.random(), calibre], i * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uCenter: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime, uPx;
      uniform vec3 uCenter;
      varying float vA; varying float vSoft; varying vec3 vCol;
      void main() {
        vec3 p = position;
        float life = fract(seed.x + uTime * (0.025 + seed.y * 0.03));
        p.y = mod(p.y + uTime * (0.05 + seed.y * 0.09), 3.2) - 0.4;
        p.x += sin(uTime * 0.4 + seed.z * 6.28) * 0.25 + sin(p.y * 2.1 + seed.x * 9.0) * 0.12;
        p.z += cos(uTime * 0.33 + seed.x * 6.28) * 0.2;
        p += uCenter;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float big = step(1.5, seed.w), mid = step(0.5, seed.w) - big;
        float size = mix(1.4, 3.2, mid) + big * 20.0;
        gl_PointSize = size * uPx * (2.2 / -mv.z);
        vSoft = big;
        float flick = mix(1.0, 0.55 + 0.45 * sin(uTime * (3.0 + seed.z * 5.0) + seed.x * 20.0), mid);
        // Out-of-focus discs stay faint: at .16 one landing on the lit skin
        // read as a pale blot, not as an ember near the lens (phone, 28.10).
        vA = sin(life * 3.14159) * flick * mix(0.55, 0.9, mid) * mix(1.0, 0.07, big);
        vCol = mix(vec3(1.0, 0.25, 0.2), vec3(1.0, 0.48, 0.3), seed.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vSoft; varying vec3 vCol;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float core = mix(smoothstep(1.0, 0.0, d) * smoothstep(1.0, 0.2, d),
                         smoothstep(1.0, 0.82, d), vSoft);
        gl_FragColor = vec4(vCol * 2.2, core * vA);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

// Sparks past the lens (owner, 29.10.2026): half-transparent, out of focus,
// a glint more than a dot, flying by one at a time and often, not as a
// pattern. Each has its own period and is out only a part of it, so they
// come irregularly. They live in the camera's own space (placed on the camera
// every frame): x, y in fractions of the half frame, z in metres before it.
function flyers(count) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3), seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    pos.set([Math.random() * 2 - 1, 0, -(0.45 + Math.random() * 1.1)], i * 3);
    // Quick (owner, 29.10.2026: "much faster"): across the frame in 0.5–1.3 s,
    // one every 2.5–6 s each, so as often as before.
    seed.set([Math.random(), 2.5 + Math.random() * 3.5, Math.random(), Math.random()], i * 4);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uTan: { value: 0.4 }, uAspect: { value: 1.6 } },
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime, uPx, uTan, uAspect;
      varying float vA; varying float vAng; varying vec3 vCol;
      void main() {
        // seed: x offset, y period, z drift, w size. Out for a fifth of the period.
        float ph = fract(uTime / seed.y + seed.x);
        float u = ph / 0.22;
        float on = step(u, 1.0);
        u = min(u, 1.0);
        float d = -position.z;
        float hy = uTan * d, hx = hy * uAspect;
        float lap = floor(uTime / seed.y + seed.x);
        float x0 = fract(sin((lap + seed.z * 13.0) * 78.233) * 43758.5) * 2.0 - 1.0;
        float dx = (seed.z - 0.5) * 1.1;
        vec3 p = vec3((x0 + dx * u + sin(u * 6.0 + seed.x * 9.0) * 0.06) * hx,
                      (-1.15 + 2.4 * u) * hy, position.z);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (14.0 + seed.w * 26.0) * uPx * (0.9 / d);
        vAng = atan(2.4 * hy, dx * hx);
        vA = on * pow(sin(u * 3.14159), 1.5) * mix(0.18, 0.34, seed.w);
        vCol = mix(vec3(1.0, 0.42, 0.24), vec3(1.0, 0.66, 0.42), seed.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vAng; varying vec3 vCol;
      void main() {
        vec2 q = gl_PointCoord - 0.5;
        q.y = -q.y;
        float c = cos(vAng), s = sin(vAng);
        q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
        // Drawn out along its flight: a streak of light, not a disc.
        float d = length(vec2(q.x, q.y * 3.6)) * 2.0;
        float glow = pow(smoothstep(1.0, 0.0, d), 1.6);
        float core = smoothstep(0.35, 0.0, d) * 0.6;
        gl_FragColor = vec4(vCol * 1.6, (glow + core) * vA);
      }`,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 10;
  return pts;
}

// ---------------------------------------------------------------- grade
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
    // Integer hash (pcg3d): the sin() hash runs out of precision on large
    // pixel coordinates and shows structure on some GPUs.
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
      // Fringing only towards the corners, where a real lens would show it.
      vec2 off = c * r2 * 0.012;
      vec3 col = vec3(texture2D(tDiffuse, vUv + off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - off).b);
      // A quarter of the colour out (owner: "mute the colours a little").
      col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, 0.74);
      col *= mix(1.0, 0.42, smoothstep(0.08, 0.62, r2 * 1.5));
      // Film grain, here and not as a page layer (owner, 29.10.2026, "strobe"):
      // the Sowa-style layer swapped a whole-screen picture sixteen times a
      // second, and a frame where the new one was not decoded yet left the
      // screen without it — the brightness of the whole frame jumped. In the
      // shader the noise changes 24 times a second (film), per pixel, with
      // the same mean, so the frame as a whole never flickers. Grey noise mixed
      // in at .067 — the Sowa layer's look at the owner's two-thirds-lighter
      // strength.
      uvec3 r = pcg(uvec3(uvec2(vUv * uRes), uint(floor(uTime * 24.0))));
      vec3 f = vec3(r) / 4294967295.0;
      float g = (f.x + f.y + f.z) / 3.0;
      col = mix(col, vec3(g), 0.067 * uGrain);
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// ---------------------------------------------------------------- mount
export async function mount(root, opts) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = () => innerWidth < innerHeight * 1.05;
  const nav = navigator;
  const light = innerWidth < 900 || (nav.deviceMemory && nav.deviceMemory < 4) || nav.connection?.saveData;
  const modelUrl = light ? opts.models.lo : opts.models.hi;

  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', alpha: false });
  // Pixel density: capped, then trimmed live by frame time (see frame()).
  // Measured on a GTX 1050 Ti: 1920×1080 at density 1 holds the display rate,
  // at 1.5 it falls to 29 fps — the fill rate, not the model, is the cost.
  const dprCap = Math.min(devicePixelRatio, light ? 1.25 : 1.5);
  let dprScale = 1;
  renderer.setPixelRatio(dprCap);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG, 0.16);
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60);

  // Image-based light from a dark red room: a crimson upper back, near-black
  // floor. RoomEnvironment would have lit the scales like a studio.
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec3 vP; void main(){ vec3 d = normalize(vP);
      vec3 col = mix(vec3(0.012, 0.004, 0.004), vec3(0.32, 0.05, 0.04), smoothstep(-0.2, 0.8, d.y));
      col += vec3(0.9, 0.16, 0.1) * pow(max(dot(d, normalize(vec3(-0.7, 0.45, -0.55))), 0.0), 6.0);
      gl_FragColor = vec4(col, 1.0); }`,
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.02).texture;

  // Rim from the glow behind and to the right of the frame; a dim warm key from
  // the front left so the face has form; the strokes on the skin do the rest.
  // Measured against the author's preview: with the rim leading, the skin
  // read as one red blot; the scales need a near-neutral key to show.
  // Owner, 29.10.2026: less glossy, less bright, towards realism — a weaker,
  // more neutral key, a weaker rim, half the environment in the skin.
  const rim = new THREE.DirectionalLight(0xff4a3a, 2.3);
  const key = new THREE.DirectionalLight(0xe6dcd6, 1.45);
  const hemi = new THREE.HemisphereLight(0x4a1a1a, 0x040102, 0.6);
  scene.add(rim, rim.target, key, key.target, hemi);

  // The backdrop first: the gate (owner, 29.10.2026) shows the ground and the
  // fog alone while the model loads behind it.
  const backTex = await new THREE.TextureLoader().loadAsync(opts.backdrop);
  backTex.colorSpace = THREE.SRGBColorSpace;
  backTex.generateMipmaps = true;
  backTex.minFilter = THREE.LinearMipmapLinearFilter;
  const back = backdropMesh(backTex);
  scene.add(back);

  // Smoke lit by the glow, not shadow: dark fog on this ground is invisible.
  // Dusty red-grey, lighter than the skin: in the creature's own red the
  // front layer vanished into the body (checked by painting it green).
  // Owner, 29.10.2026: "the fog is hardly seen" — lighter, denser, sharper
  // billows, and a faster drift so the movement itself reads.
  // The far layer much the stronger (owner, 29.10.2026): it is what parts
  // the creature from the ruins.
  const fogBack = fogLayer({ alpha: 0.78, color: 0x451412, lit: 0xdf644a, seed: 3.1, front: false, drift: 0.065 });
  // Front: subtle, rich ember-lit mist low in the frame so the creature stays crisp.
  const fogFront = fogLayer({ alpha: 0.28, color: 0x2a0e0d, lit: 0xc2543e, seed: 7.7, front: true, drift: 0.095 });
  const fogs = [fogBack, fogFront];
  scene.add(...fogs);
  const sparks = embers(light ? 90 : 170);
  scene.add(sparks);
  const glints = flyers(light ? 5 : 7);
  scene.add(glints);

  // The model hangs from a rig, so the entrance can swing all of it around a
  // point without touching the pose.
  const rig = new THREE.Group();
  scene.add(rig);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.55, 0.8);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  // Switches for checking a symptom on someone else's screen: ?nograin.
  if (new URLSearchParams(location.search).has('nograin')) grade.uniforms.uGrain.value = 0;

  // The veil: the same front fog once more, over the page's text (owner,
  // 29.10.2026: "let the fog run over the text"). The text is DOM, so the fog
  // that crosses it has to be a layer above it — its own small transparent
  // canvas at half resolution, the front shader written premultiplied and
  // straight to the screen (no tone mapping, colours as given).
  let veil = null;
  if (opts.veil) {
    veil = new THREE.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true });
    veil.setPixelRatio(Math.min(devicePixelRatio, 1));
    veil.setClearColor(0x000000, 0);
    veil.outputColorSpace = THREE.LinearSRGBColorSpace;
    const raw = (hex) => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);
    veil.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      uniforms: {
        uTime: { value: 0 }, uAlpha: { value: opts.veil.alpha ?? 0.2 }, uSeed: { value: 11.3 },
        uFront: { value: 1 }, uDrift: { value: 0.085 }, uAspect: { value: 1.73 },
        uFlow: { value: null }, uRes: { value: new THREE.Vector2(1, 1) },
        uColor: { value: raw(0x260c0c) }, uLit: { value: raw(0xb44c3a) },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: FOG_FRAG.replace('gl_FragColor = vec4(col, a);', 'gl_FragColor = vec4(col * a, a);'),
    });
    veil.scene = new THREE.Scene();
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), veil.mat);
    q.frustumCulled = false;
    veil.scene.add(q);
    veil.cam = new THREE.Camera();
    veil.domElement.setAttribute('aria-hidden', 'true');
    veil.domElement.className = 'veil';
    opts.veil.parent.appendChild(veil.domElement);
  }

  // Water under the front fog: one flow per canvas (textures do not cross
  // WebGL contexts), fed the same strokes, so the two stay in step.
  const flow = new Flow(renderer);
  if (veil) veil.flow = new Flow(veil);
  let fx = -1, fy = -1;
  addEventListener('pointermove', (e) => {
    // Over the page panel, the menu or the bar the hand is reading, not
    // stirring: the fog under an open panel stays as it is, so closing the
    // panel does not uncover a cleared patch running back (owner, 29.10.2026).
    if (e.target.closest?.('.panel, .menu, .top, .gate, .eq')) { fx = fy = -1; return; }
    const x = e.clientX / innerWidth, y = 1 - e.clientY / innerHeight;
    if (fx >= 0) {
      flow.push(x, y, x - fx, y - fy);
      veil?.flow.push(x, y, x - fx, y - fy);
    }
    fx = x; fy = y;
  }, { passive: true });
  addEventListener('pointerleave', () => { fx = fy = -1; });

  // ---- state
  let shot = SHOTS[0];
  let model = null, mixer = null, actions = null, pose = null;
  const bones = {};
  // Where the head stands in this clip before the model has loaded, so the
  // gate's camera already looks where the creature will be.
  const aim = new THREE.Vector3(-0.5, 1.8, 0.95);
  const yaw = { x: 0, v: 0 }, pitch = { x: 0, v: 0 }, par = { x: 0, v: 0 }, parY = { x: 0, v: 0 };
  const jaw = { x: 0, v: 0 };
  const pointer = { x: 0.2, y: 0, at: -1e9 };
  const UP = new THREE.Vector3(0, 1, 0);
  // The entrance (owner, 29.10.2026): the creature stands behind the viewer's
  // back and the whole model turns round a circle into its place, slowly.
  // ENTER_FROM is where the arc starts, radians round a vertical axis through
  // the camera — negative: it turns in from the right, right to left (owner,
  // 29.10.2026, the first cut came from the left); ENTER_FOR is its length.
  const ENTER_FROM = -1.35, ENTER_FOR = reduced ? 0.01 : 6.5;
  // The pages (owner, 29.10.2026): on the first section opened it leaves to
  // the LEFT round the same circle and is gone; on the third it comes back
  // from the left, mirrored, its snout now pointing right into the free strip
  // beside the panel; home brings it back in from the right as at the start.
  // One arc animation drives all of it: the angle round the camera's vertical
  // axis (negative = off to the right, positive = off to the left), and a
  // mirror that only ever flips while the creature is out of the frame.
  const OFF = 1.35;
  const arc = { from: ENTER_FROM, to: ENTER_FROM, t0: 0, dur: 1, after: null, ease: 'both' };
  let angle = ENTER_FROM, mirrored = false, shown = false, entered = false;
  function swing(to, dur, after = null, ease = 'both') {
    Object.assign(arc, { from: angle, to, t0: time, dur: reduced ? 0.01 : dur, after, ease });
  }
  // Where the head stands on screen: the shot's own shift at home; mirrored,
  // well to the left, in the strip the panel leaves free.
  const MIRROR_SHIFT = { wide: [-0.33, 0.06], phone: [0, 0.04] };
  const shift = { x: 0, y: 0, ready: false };
  const pivot = new THREE.Vector3(), tmpV = new THREE.Vector3();
  const mSwing = new THREE.Matrix4(), mMirror = new THREE.Matrix4(), mTmp = new THREE.Matrix4();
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
    veil?.setSize(w, h);
    const db = renderer.getDrawingBufferSize(new THREE.Vector2());
    for (const f of fogs) { f.material.uniforms.uRes.value.copy(db); f.material.uniforms.uAspect.value = w / h; }
    if (veil) veil.mat.uniforms.uAspect.value = w / h;
    if (veil) veil.mat.uniforms.uRes.value.copy(veil.getDrawingBufferSize(new THREE.Vector2()));
  }

  // Pointer: the screen as -1..1. Touch drags count; a still finger lets go.
  const onMove = (e) => {
    pointer.x = (e.clientX / innerWidth) * 2 - 1;
    pointer.y = -((e.clientY / innerHeight) * 2 - 1);
    pointer.at = performance.now();
  };
  addEventListener('pointermove', onMove, { passive: true });
  addEventListener('pointerdown', onMove, { passive: true });
  // Phones without a finger on the glass: the tilt, where it comes without a
  // permission prompt. iOS asks for one, and a prompt on the first screen is
  // worse than a head that only follows the finger.
  addEventListener('deviceorientation', (e) => {
    if (e.gamma == null || performance.now() - pointer.at < 2500) return;
    pointer.tx = THREE.MathUtils.clamp(e.gamma / 30, -1, 1);
    pointer.ty = THREE.MathUtils.clamp((45 - e.beta) / 30, -1, 1);
    pointer.tiltAt = performance.now();
  });

  function place(time, dt, first) {
    const now = performance.now();
    let tx = pointer.x, ty = pointer.y;
    if (now - pointer.at > 4000) {
      if (pointer.tiltAt && now - pointer.tiltAt < 1500) { tx = pointer.tx; ty = pointer.ty; }
      else { tx = Math.sin(time * 0.12) * 0.6 + 0.15; ty = Math.sin(time * 0.075 + 1.3) * 0.35; }
    }

    if (model) {
      // The clip, ping-pong over the part we keep: the body at 0.6 of the
      // author's speed, the arms at 0.3 (owner, 28.10.2026).
      setClipTimes(actions, time, reduced ? 0.5 : 1);
      // Snout points left in profile: the cursor left of centre is "ahead",
      // so the turn towards the viewer gets the longer half of the range.
      // Mirrored, the pointer is mirrored too, so the head still turns to it.
      const yawT = THREE.MathUtils.clamp(-0.35 + ((mirrored ? -tx : tx) + 1) * 0.675, -0.35, 1) * LOOK.yaw;
      const pitchT = -ty * LOOK.pitch;
      // A heavy head: it takes about a second and a half to settle on the pointer.
      const om = reduced ? 1.1 : 1.8;
      spring(yaw, yawT, om, dt);
      spring(pitch, pitchT, om, dt);
      // The jaw opens with the roar now sounding: quick to open, slower to close.
      const roar = Math.min(1, (opts.roarLevel ? opts.roarLevel() : 0) * 3.2);
      spring(jaw, roar * 0.32, roar * 0.32 > jaw.x ? 14 : 5, dt);
      pose(mixer, yaw.x, pitch.x, jaw.x);
      // Aim at the pose in its place, before the entrance swings it: the
      // camera holds the final shot and the creature turns into it.
      rig.matrix.identity();
      rig.updateMatrixWorld(true);
      const tgt = headTarget(bones, shot, THREE);
      if (first) aim.copy(tgt);
      else aim.lerp(tgt, 1 - Math.exp(-dt * 0.9));
    }

    spring(par, reduced ? 0 : tx * 0.06, 1.2, dt);
    spring(parY, reduced ? 0 : ty * 0.03, 1.2, dt);
    camera.position.set(
      aim.x + shot.cam[0] * shot.dist,
      aim.y + shot.cam[1] * shot.dist + parY.x,
      aim.z + shot.cam[2] * shot.dist - par.x,
    );
    camera.lookAt(aim);
    // The frame eases between the home shift and the mirrored one.
    const want = mirrored ? MIRROR_SHIFT[shot.name] : shot.shift;
    if (!shift.ready || first) { shift.x = want[0]; shift.y = want[1]; shift.ready = true; }
    const ks = 1 - Math.exp(-dt * 2.2);
    shift.x += (want[0] - shift.x) * ks;
    shift.y += (want[1] - shift.y) * ks;
    camera.setViewOffset(w, h, -shift.x * w, -shift.y * h, w, h);
    camera.updateProjectionMatrix();

    if (model) {
      // The swing round the camera's vertical axis. Coming in it is a
      // smootherstep — gathers itself, travels, settles; going out it only
      // accelerates, it does not slow down to leave.
      const k = Math.min(1, (time - arc.t0) / arc.dur);
      const e = arc.ease === 'in' ? k * k * k : k * k * k * (k * (k * 6 - 15) + 10);
      angle = arc.from + (arc.to - arc.from) * e;
      if (k >= 1 && arc.after) { const f = arc.after; arc.after = null; f(); }
      model.visible = shown;
      pivot.set(camera.position.x, 0, camera.position.z);
      mSwing.makeTranslation(pivot.x, 0, pivot.z)
        .multiply(mTmp.makeRotationAxis(UP, angle))
        .multiply(mTmp.makeTranslation(-pivot.x, 0, -pivot.z));
      if (mirrored) {
        // Reflection in the vertical plane through the aim and the lens: on
        // screen, a left-right flip about the head. three flips the winding
        // itself when a world matrix has a negative determinant.
        const n = tmpV.subVectors(camera.position, aim).setY(0).normalize().cross(UP).normalize();
        mMirror.set(
          1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.z, 0,
          -2 * n.y * n.x, 1 - 2 * n.y * n.y, -2 * n.y * n.z, 0,
          -2 * n.z * n.x, -2 * n.z * n.y, 1 - 2 * n.z * n.z, 0,
          0, 0, 0, 1);
        mMirror.premultiply(mTmp.makeTranslation(aim.x, aim.y, aim.z)).multiply(mTmp.makeTranslation(-aim.x, -aim.y, -aim.z));
        mSwing.multiply(mMirror);
      }
      rig.matrix.copy(mSwing);
      rig.updateMatrixWorld(true);
    }

    // Lights and fog ride with the creature, not with the world origin: the
    // root drifts ±17 cm through the clip.
    const view = new THREE.Vector3().subVectors(camera.position, aim).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(view, UP).normalize();
    rim.position.copy(aim).addScaledVector(view, -2.4).addScaledVector(right, -1.6).add(new THREE.Vector3(0, 1.8, 0));
    rim.target.position.copy(aim);
    key.position.copy(aim).addScaledVector(view, 2).addScaledVector(right, 1.4).add(new THREE.Vector3(0, 1.4, 0));
    key.target.position.copy(aim);
    camera.updateMatrixWorld();
    const reach = camera.position.distanceTo(aim);
    hang(fogBack, camera, reach + 0.9, shift.x, shift.y);
    // A third of the way: the shoulder and arm come closer to the lens than
    // half the distance to the head and hid a layer hung there.
    hang(fogFront, camera, reach * 0.32, shift.x, shift.y);
    sparks.material.uniforms.uCenter.value.copy(aim).add(new THREE.Vector3(0, -1.4, 0)).addScaledVector(view, -0.4);

    back.material.uniforms.uShift.value.set(-par.x * 0.5, -parY.x * 0.6);
    const t = reduced ? 0 : time;
    back.material.uniforms.uTime.value = t;
    for (const f of fogs) f.material.uniforms.uTime.value = t;
    if (veil) veil.mat.uniforms.uTime.value = t;
    sparks.material.uniforms.uTime.value = t;
    glints.position.copy(camera.position);
    glints.quaternion.copy(camera.quaternion);
    glints.material.uniforms.uTime.value = time;
    grade.uniforms.uTime.value = t;
  }

  resize();
  // A window resize clears the canvases: redraw at once, in the same task.
  addEventListener('resize', () => { resize(); place(time, 0, false); draw(0); });
  const clock = new THREE.Clock();
  let time = 0, running = true, paused = false;

  // First frame is drawn before the canvas joins the page, so the page's own
  // fade (it watches #root for a canvas) brings in a finished picture.
  place(0, 1 / 60, true);
  composer.render();
  renderer.domElement.setAttribute('aria-hidden', 'true');
  root.appendChild(renderer.domElement);

  // Off screen or in a hidden tab: no frames. The works below the fold do not
  // pay for a creature nobody is looking at.
  const io = new IntersectionObserver(([e]) => { running = e.isIntersecting; if (running) clock.getDelta(); }, { threshold: 0 });
  io.observe(opts.watch || root);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) clock.getDelta(); });

  // Adaptive resolution, one way only. Each change reallocates the drawing
  // buffer, which flashes the frame; the first version also stepped back up,
  // and on a machine hovering near the threshold it flipped every few seconds
  // — the whole frame shook like a strobe (owner, 29.10.2026). Now: nothing
  // during the first six seconds (shaders compiling, model uploading), then a
  // step down only after three slow seconds in a row, never back up.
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

  // Draw both canvases. Called by the frame loop, and right after any resize:
  // resizing a canvas clears it, and a cleared canvas left to the compositor
  // is a black frame — the whole screen flashed (owner, 29.10.2026, "strobe").
  function draw(dt) {
    const aspect = w / Math.max(1, h);
    flow.step(dt, aspect);
    for (const f of fogs) f.material.uniforms.uFlow.value = flow.texture;
    composer.render();
    if (veil) {
      veil.flow.step(dt, aspect);
      veil.mat.uniforms.uFlow.value = veil.flow.texture;
      veil.render(veil.scene, veil.cam);
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (paused || !running || document.hidden) return;
    const raw = clock.getDelta();
    const dt = Math.min(raw, 0.05);
    time += dt;
    // Before drawing, never after: a density change resizes the canvases.
    if (raw < 0.25) adapt(raw, now);
    place(time, dt, false);
    draw(dt);
  }
  requestAnimationFrame(frame);

  // The model, in the background; the gate shows its progress.
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(modelUrl, (e) => {
    if (e.total) opts.onProgress?.(Math.min(0.99, e.loaded / e.total));
  });
  model = gltf.scene;
  model.traverse((o) => {
    if (o.isBone) bones[o.name] = o;
    if (o.isMesh) {
      o.frustumCulled = false; // skinned bounds lag the pose; the shot is fixed anyway
      const m = o.material;
      m.envMapIntensity = 0.45;
      // Rougher, less metal: the wet sheen read as plastic.
      m.roughness = Math.min(1, (m.roughness ?? 1) * 1.35);
      m.metalness = (m.metalness ?? 0) * 0.5;
      // The file asks for 8.9; that burns the strokes into white blots.
      if (m.emissiveIntensity > 1) m.emissiveIntensity = 1.7;
      m.emissive?.multiply(new THREE.Color(1, 0.38, 0.32));
    }
  });
  rig.matrixAutoUpdate = false;
  rig.add(model);
  mixer = new THREE.AnimationMixer(model);
  actions = splitClip(gltf.animations[0]).map((c) => mixer.clipAction(c));
  for (const a of actions) a.play();
  pose = headTurner(bones, THREE);
  // Compile the creature's shaders now, while it is still hidden, so the first
  // frame of the entrance does not stall on them.
  renderer.compile(scene, camera);
  model.visible = false;
  place(time, 1 / 60, true);
  opts.onProgress?.(1);

  return {
    // Start the entrance (the gate's buttons call this).
    enter() {
      if (shown) return;
      shown = true; angle = ENTER_FROM;
      swing(0, ENTER_FOR, () => { if (!entered) { entered = true; opts.onEntered?.(); } });
    },
    // Straight into a page (a deep link): no entrance, the creature is out.
    skipEntrance() { shown = false; angle = OFF; entered = true; opts.onEntered?.(); },
    // First section opened: off to the left, gone — slowly, a smooth arc
    // (owner, 29.10.2026: "much slower, both ways").
    leave() {
      mirrored = true;
      shown = true;
      swing(0, 4);
    },
    // The third: back from the left, mirrored, snout to the right.
    returnMirrored() {
      const come = () => { mirrored = true; shown = true; angle = OFF; swing(0, 9); };
      if (shown && !mirrored) swing(OFF, 6, come); else if (!shown) come();
    },
    // Home: back in from the right as at the start, whatever it was doing.
    home() {
      const come = () => { mirrored = false; shown = true; angle = ENTER_FROM; swing(0, 8); };
      if (shown && (mirrored || angle !== 0)) swing(OFF, 6, come); else if (!shown) come();
    },
    // Handles for tuning from the console (window.__creature on the page).
    scene, camera, renderer, flow, bones, model, rim, key, hemi, bloom, grade, back, fog: fogs, sparks, composer, resize,
    pause() {
      paused = true;
      if (veil) veil.domElement.style.display = 'none';
    },
    renderNow() {
      composer.render();
    },
    resume() {
      paused = false;
      if (veil) veil.domElement.style.display = '';
      renderer.setPixelRatio(dprCap * dprScale);
      resize();
      clock.getDelta();
    },
    burstFog(x = 0.25, y = 0.25, strength = 0.14) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const dx = Math.cos(a) * strength, dy = Math.sin(a) * strength;
        flow.push(x + Math.cos(a) * 0.03, y + Math.sin(a) * 0.03, dx, dy);
        veil?.flow.push(x + Math.cos(a) * 0.03, y + Math.sin(a) * 0.03, dx, dy);
      }
    },
    setTime: (t) => (time = t), density: () => dprCap * dprScale,
  };
}
