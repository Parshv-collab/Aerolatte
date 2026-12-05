// Vintage CRT Monitor Room (#explore) — zoom-out reveal from the hero page
// into an ultra-realistic CRT monitor on a pedestal, showing fitted snapshots
// of the sample sites with left/right arrow navigation (no scrolling).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CRT_VERT, CRT_FRAG } from './crt.glsl.js';
import { SAMPLES, loadSampleTexture, getFallbackPosterUrl } from './samples.js';

// ============================================================================
// TUNING CONSTANTS (timings, CRT strengths, camera angles, monitor look)
// ============================================================================
export const TUNING = {
  TIMING: {
    zoomOutMs: 2100,      // slow zoom-out from flush screen -> 3/4 CRT reveal
    channelSwitchMs: 340, // static pulse when switching hero->samples or samples
    powerOffMs: 380,      // CRT collapse on exit
    zoomInMs: 650,        // zoom into screen before opening site/preview
    reducedMs: 240,       // quick cross-fade for prefers-reduced-motion
  },
  CRT: {
    resW: 1280,
    resH: 960,
    curvature: 0.095,
    scanline: 0.13,
    aberration: 0.0038,
    flicker: 0.015,
    grain: 0.038,
  },
  CAMERA: {
    fov: 35,
    // Low-angle 3/4 view (below and left, looking up-right, matching reference)
    pos: [-1.18, -0.28, 2.56],
    target: [0.02, 0.08, 0.0],
    screenCenter: [0.0, 0.11, 0.105],
    mobileZBoost: 0.78,
    idleDriftDeg: 0.45,
    parallaxDeg: 2.6,
  },
  MONITOR: {
    // Flip to true (or pass ?glb=1) when /assets/monitor/crt.glb is supplied
    useCustomGlb: false,
    glbUrl: './assets/monitor/crt.glb',
    bodyColor: 0xdcd7cd,
    roughness: 0.48,
    clearcoat: 0.22,
  },
};

const qs = new URLSearchParams(location.search);
const LOW_FX = qs.has('lowfx');
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const USE_GLB = TUNING.MONITOR.useCustomGlb || qs.has('glb');

// ---- Studio HDRI-style PMREM Environment for realistic PBR reflections ----
function buildStudioEnv(renderer) {
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vP; void main(){
        vec3 d = normalize(vP);
        // Dark studio void with soft overhead & upper-left softbox + subtle cool right strip
        vec3 col = vec3(0.022, 0.022, 0.025);
        float topBox = smoothstep(0.55, 0.92, d.y) * smoothstep(0.5, 0.0, abs(d.x));
        float leftKey = smoothstep(0.45, 0.88, dot(d, normalize(vec3(-0.7, 0.55, 0.45))));
        float rightRim = smoothstep(0.6, 0.95, dot(d, normalize(vec3(0.85, 0.25, -0.35))));
        col += vec3(0.95, 0.92, 0.88) * topBox * 0.85;
        col += vec3(1.0, 0.95, 0.88) * leftKey * 0.95;
        col += vec3(0.55, 0.72, 0.95) * rightRim * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }`,
    }),
  ));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.03);
  pmrem.dispose();
  return rt;
}

// ---- Molded ABS plastic micro-grain bump + roughness map ----
function makePlasticMaps() {
  const bumpCv = document.createElement('canvas');
  bumpCv.width = bumpCv.height = 256;
  const g = bumpCv.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 118 + Math.floor(Math.random() * 26);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const bump = new THREE.CanvasTexture(bumpCv);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(8, 8);
  return bump;
}

// ---- Soft radial contact shadow ----
function makeShadowTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  const rad = g.createRadialGradient(128, 128, 18, 128, 128, 124);
  rad.addColorStop(0, 'rgba(0,0,0,0.85)');
  rad.addColorStop(0.5, 'rgba(0,0,0,0.38)');
  rad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(cv);
}

// ---- High-poly smooth chamfered box ----
function roundedBoxGeo(w, h, d, r = 0.035, segs = 10) {
  const s = new THREE.Shape();
  const hw = w / 2 - r, hh = h / 2 - r;
  s.moveTo(-hw, -h / 2);
  s.lineTo(hw, -h / 2);
  s.quadraticCurveTo(w / 2, -h / 2, w / 2, -hh);
  s.lineTo(w / 2, hh);
  s.quadraticCurveTo(w / 2, h / 2, hw, h / 2);
  s.lineTo(-hw, h / 2);
  s.quadraticCurveTo(-w / 2, h / 2, -w / 2, hh);
  s.lineTo(-w / 2, -hh);
  s.quadraticCurveTo(-w / 2, -h / 2, -hw, -h / 2);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: Math.max(0.01, d - r * 2),
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r,
    bevelSegments: segs,
    curveSegments: 14,
  });
  geo.center();
  return geo;
}

// ---- Swappable CRT Monitor Builder / GLB Loader ----
async function loadOrBuildMonitor(screenMat) {
  if (USE_GLB) {
    try {
      const gltf = await new GLTFLoader().loadAsync(TUNING.MONITOR.glbUrl);
      const group = gltf.scene;
      let foundScreen = null;
      group.traverse((o) => {
        if (o.isMesh && /screen|crt|display/i.test(o.name)) {
          o.material = screenMat;
          foundScreen = o;
        }
        if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
      });
      if (foundScreen) return { group, screenMesh: foundScreen, ledMat: null };
    } catch (err) {
      console.warn('CRT GLB fallback to procedural:', err);
    }
  }
  return buildUltraRealisticMonitor(screenMat);
}

function buildUltraRealisticMonitor(screenMat) {
  const group = new THREE.Group();
  const bumpTex = makePlasticMaps();

  const plastic = new THREE.MeshPhysicalMaterial({
    color: TUNING.MONITOR.bodyColor,
    roughness: TUNING.MONITOR.roughness,
    metalness: 0.02,
    clearcoat: TUNING.MONITOR.clearcoat,
    clearcoatRoughness: 0.36,
    bumpMap: bumpTex,
    bumpScale: 0.0018,
    envMapIntensity: 0.9,
  });
  const plasticTrim = new THREE.MeshPhysicalMaterial({
    color: 0xc9c3b8,
    roughness: 0.56,
    metalness: 0.02,
    bumpMap: bumpTex,
    bumpScale: 0.0022,
    envMapIntensity: 0.75,
  });
  const darkRecess = new THREE.MeshStandardMaterial({
    color: 0x131315,
    roughness: 0.82,
    metalness: 0.05,
  });
  const brushedMetal = new THREE.MeshStandardMaterial({
    color: 0xbcb7ae,
    roughness: 0.28,
    metalness: 0.85,
  });
  const glassCoat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.09,
    roughness: 0.05,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    ior: 1.52,
    depthWrite: false,
    envMapIntensity: 1.4,
  });

  const addPart = (geo, mat, x, y, z, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = shadow;
    group.add(m);
    return m;
  };

  // Screen & outer bezel dimensions
  const bezelW = 1.62, bezelH = 1.34, bezelD = 0.26;
  const openW = 1.20, openH = 0.90;
  const sideW = (bezelW - openW) / 2;
  const topH = 0.16, botH = bezelH - openH - topH;

  // Sculpted front bezel frame with deep chamfered opening
  addPart(roundedBoxGeo(bezelW, topH, bezelD, 0.028, 10), plastic, 0, bezelH / 2 - topH / 2 + 0.06, 0.18);
  addPart(roundedBoxGeo(bezelW, botH, bezelD, 0.028, 10), plastic, 0, -bezelH / 2 + botH / 2 + 0.06, 0.18);
  addPart(roundedBoxGeo(sideW, openH + 0.04, bezelD, 0.024, 10), plastic, -openW / 2 - sideW / 2, 0.11, 0.18);
  addPart(roundedBoxGeo(sideW, openH + 0.04, bezelD, 0.024, 10), plastic, openW / 2 + sideW / 2, 0.11, 0.18);

  // Inner angled bezel step (gives the authentic deep CRT hood look from the reference)
  const stepT = 0.028;
  addPart(roundedBoxGeo(openW + 0.08, stepT, 0.12, 0.008, 4), plasticTrim, 0, 0.11 + openH / 2 + 0.014, 0.12);
  addPart(roundedBoxGeo(openW + 0.08, stepT, 0.12, 0.008, 4), plasticTrim, 0, 0.11 - openH / 2 - 0.014, 0.12);
  addPart(roundedBoxGeo(stepT, openH + 0.04, 0.12, 0.008, 4), plasticTrim, -openW / 2 - 0.014, 0.11, 0.12);
  addPart(roundedBoxGeo(stepT, openH + 0.04, 0.12, 0.008, 4), plasticTrim, openW / 2 + 0.014, 0.11, 0.12);

  // Deep dark CRT rubber/plastic gasket around screen
  addPart(new THREE.BoxGeometry(openW + 0.03, openH + 0.03, 0.06), darkRecess, 0, 0.11, 0.075, false);

  // Curved phosphor CRT screen + separate glossy outer glass shell
  const scrGeo = new THREE.PlaneGeometry(openW, openH, 36, 28);
  const pos = scrGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i) / (openW * 0.5);
    const ny = pos.getY(i) / (openH * 0.5);
    const dome = Math.max(0, 1.0 - (nx * nx * 0.42 + ny * ny * 0.42));
    pos.setZ(i, dome * 0.042);
  }
  scrGeo.computeVertexNormals();
  const screenMesh = new THREE.Mesh(scrGeo, screenMat);
  screenMesh.position.set(0, 0.11, 0.095);
  group.add(screenMesh);

  const glassMesh = new THREE.Mesh(scrGeo, glassCoat);
  glassMesh.position.set(0, 0.11, 0.102);
  group.add(glassMesh);

  // Lower control chin + molded parting seam
  const chinY = -0.52;
  addPart(roundedBoxGeo(bezelW - 0.02, 0.22, 0.28, 0.025, 8), plastic, 0, chinY, 0.17);
  addPart(new THREE.BoxGeometry(bezelW, 0.007, 0.295), darkRecess, 0, chinY + 0.11, 0.17, false);

  // Two knurled rotary knobs with brushed metal faceplates
  for (const kx of [0.08, 0.21]) {
    const kGeo = new THREE.CylinderGeometry(0.026, 0.030, 0.034, 24);
    kGeo.rotateX(Math.PI / 2);
    addPart(kGeo, plasticTrim, kx, chinY + 0.015, 0.315);
    const capGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.006, 24);
    capGeo.rotateX(Math.PI / 2);
    addPart(capGeo, brushedMetal, kx, chinY + 0.015, 0.333, false);
  }

  // Recessed LED lens + tactile power button + floppy/media slot
  addPart(new THREE.BoxGeometry(0.034, 0.022, 0.012), darkRecess, 0.32, chinY + 0.015, 0.312, false);
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0xf13f3a,
    emissive: 0xf13f3a,
    emissiveIntensity: 1.6,
    roughness: 0.25,
  });
  addPart(new THREE.BoxGeometry(0.020, 0.010, 0.016), ledMat, 0.32, chinY + 0.015, 0.314, false);

  addPart(new THREE.BoxGeometry(0.088, 0.064, 0.014), darkRecess, 0.44, chinY + 0.015, 0.308, false);
  addPart(roundedBoxGeo(0.074, 0.052, 0.028, 0.008, 4), plastic, 0.44, chinY + 0.015, 0.318);

  // Floppy/media slot on lower right
  addPart(new THREE.BoxGeometry(0.28, 0.016, 0.018), darkRecess, 0.24, chinY - 0.062, 0.308, false);

  // Tapered multi-stepped rear CRT tube housing
  addPart(roundedBoxGeo(1.50, 1.24, 0.56, 0.04, 8), plastic, 0, 0.06, -0.22);
  addPart(roundedBoxGeo(1.08, 0.88, 0.54, 0.05, 8), plastic, 0, 0.02, -0.68);
  addPart(roundedBoxGeo(0.62, 0.52, 0.22, 0.03, 6), plasticTrim, 0, 0.00, -1.00);

  // Molded horizontal cooling louvers on both sides
  for (const side of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      addPart(new THREE.BoxGeometry(0.022, 0.012, 0.42), darkRecess, side * 0.752, -0.22 + i * 0.036, -0.22, false);
      addPart(new THREE.BoxGeometry(0.022, 0.011, 0.36), darkRecess, side * 0.542, -0.26 + i * 0.034, -0.68, false);
    }
  }

  // Swivel-tilt gimbal collar + architectural square pedestal
  const neckGeo = new THREE.CylinderGeometry(0.30, 0.35, 0.14, 36);
  addPart(neckGeo, plasticTrim, 0, -0.68, -0.05);
  addPart(roundedBoxGeo(1.22, 0.11, 1.10, 0.022, 6), plastic, 0, -0.79, -0.04);
  addPart(roundedBoxGeo(1.06, 0.62, 0.98, 0.018, 6), plasticTrim, 0, -1.12, -0.04);

  // Soft contact shadow on pedestal top
  const shadowGeo = new THREE.PlaneGeometry(1.14, 1.02);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: makeShadowTexture(),
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
  });
  addPart(shadowGeo, shadowMat, 0, -0.732, -0.04, false);

  return { group, screenMesh, ledMat };
}

// ---- Offscreen 1280x960 CRT Screen UI (Hero Feed <-> Fitted Sample Snapshots + Arrows) ----
function createScreenUI(THREE) {
  const W = TUNING.CRT.resW, H = TUNING.CRT.resH;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const sampleTextures = new Array(SAMPLES.length).fill(null);
  SAMPLES.forEach((s, i) => {
    loadSampleTexture(s, THREE).then((t) => {
      sampleTextures[i] = t.image; // keep HTMLCanvasElement / Image for crisp 2D compositing
      t.dispose();
    });
  });

  // Hitboxes in normalized screen UV (0..1, y up) for raycasted clicks
  const HIT = {
    leftArrow: { x0: 0.015, x1: 0.095, y0: 0.38, y1: 0.62 },
    rightArrow: { x0: 0.905, x1: 0.985, y0: 0.38, y1: 0.62 },
    visitBtn: { x0: 0.10, x1: 0.90, y0: 0.08, y1: 0.86 },
  };

  let heroFrame = null;
  function captureHero(rendererDom) {
    const hc = document.createElement('canvas');
    hc.width = W;
    hc.height = H;
    const hg = hc.getContext('2d');
    const vw = innerWidth || 1, vh = innerHeight || 1;
    // Map the viewport into 1280x960 so at flushDist (cover) the visible sub-rect matches 1:1
    const sc = Math.min(W / vw, H / vh);
    const dw = vw * sc, dh = vh * sc;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;

    hg.fillStyle = '#0a0a0b';
    hg.fillRect(0, 0, W, H);
    hg.drawImage(rendererDom, ox, oy, dw, dh);

    // Draw hero DOM text & controls at their exact screen positions
    const drawEl = (sel, drawFn) => {
      const el = document.querySelector(sel);
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      drawFn(el, ox + r.left * sc, oy + r.top * sc, r.width * sc, r.height * sc);
    };

    // Left dark vignette backing behind hero text
    const vig = hg.createRadialGradient(ox, oy + dh, 0, ox, oy + dh, dw * 0.66);
    vig.addColorStop(0, 'rgba(10,10,11,0.88)');
    vig.addColorStop(0.74, 'rgba(10,10,11,0)');
    hg.fillStyle = vig;
    hg.fillRect(ox, oy, dw, dh);

    drawEl('.top-logo', (el, x, y, w, h) => {
      hg.fillStyle = '#ffffff';
      hg.font = `800 ${Math.round(18 * sc)}px "Montserrat", sans-serif`;
      hg.textAlign = 'left';
      hg.fillText(el.textContent.trim(), x, y + h * 0.72);
    });
    drawEl('.hero-status', (el, x, y, w, h) => {
      hg.fillStyle = 'rgba(255,255,255,0.06)';
      hg.fillRect(x, y, w, h);
      hg.strokeStyle = 'rgba(255,255,255,0.18)';
      hg.strokeRect(x, y, w, h);
      hg.fillStyle = '#f13f3a';
      hg.beginPath();
      hg.arc(x + 14 * sc, y + h / 2, 3.2 * sc, 0, Math.PI * 2);
      hg.fill();
      hg.fillStyle = 'rgba(255,255,255,0.82)';
      hg.font = `500 ${Math.round(11 * sc)}px "Wix Madefor Text", sans-serif`;
      hg.textAlign = 'left';
      hg.fillText(el.textContent.trim(), x + 24 * sc, y + h * 0.66);
    });
    drawEl('.hero-title', (el, x, y, w, h) => {
      hg.fillStyle = '#ffffff';
      const fs = parseFloat(getComputedStyle(el).fontSize) * sc;
      hg.font = `800 ${Math.round(fs)}px "Montserrat", sans-serif`;
      hg.textAlign = 'left';
      const words = el.textContent.trim().split(/\s+/);
      let line = '', ly = y + fs * 0.92;
      for (const wd of words) {
        const test = line ? line + ' ' + wd : wd;
        if (hg.measureText(test).width > w + 8 * sc && line) {
          hg.fillText(line, x, ly);
          line = wd;
          ly += fs * 1.04;
        } else line = test;
      }
      if (line) hg.fillText(line, x, ly);
    });
    drawEl('.who', (el, x, y, w, h) => {
      hg.fillStyle = 'rgba(255,255,255,0.78)';
      const fs = parseFloat(getComputedStyle(el).fontSize) * sc;
      hg.font = `400 ${Math.round(fs)}px "Wix Madefor Text", sans-serif`;
      hg.textAlign = 'left';
      const words = el.textContent.trim().split(/\s+/);
      let line = '', ly = y + fs * 0.95;
      for (const wd of words) {
        const test = line ? line + ' ' + wd : wd;
        if (hg.measureText(test).width > w + 6 * sc && line) {
          hg.fillText(line, x, ly);
          line = wd;
          ly += fs * 1.45;
        } else line = test;
      }
      if (line) hg.fillText(line, x, ly);
    });
    document.querySelectorAll('.hero-cap, .home-acts .bl').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const x = ox + r.left * sc, y = oy + r.top * sc, w = r.width * sc, h = r.height * sc;
      hg.strokeStyle = 'rgba(255,255,255,0.55)';
      hg.lineWidth = Math.max(1, sc);
      hg.strokeRect(x, y, w, h);
      hg.fillStyle = 'rgba(255,255,255,0.88)';
      hg.font = `500 ${Math.round(12.5 * sc)}px "Wix Madefor Text", sans-serif`;
      hg.textAlign = 'center';
      const label = el.querySelector('.bl-text>span')?.textContent || el.textContent;
      hg.fillText(label.trim(), x + w / 2, y + h * 0.62);
    });
    drawEl('.mail', (el, x, y, w, h) => {
      hg.fillStyle = '#ffffff';
      const fs = parseFloat(getComputedStyle(el).fontSize) * sc;
      hg.font = `700 ${Math.round(fs)}px "Montserrat", sans-serif`;
      hg.textAlign = 'left';
      hg.fillText(el.textContent.trim(), x, y + fs * 0.9);
      hg.fillRect(x, y + h - 2 * sc, w, 2 * sc);
    });

    heroFrame = hc;
  }

  let lastKey = '';
  function draw(mode, activeIdx, hoverZone) {
    const now = new Date();
    const sec = now.getSeconds();
    const key = `${mode}:${activeIdx}:${hoverZone}:${sec}`;
    if (key === lastKey && mode !== 'hero') return;
    lastKey = key;

    if (mode === 'hero' && heroFrame) {
      g.drawImage(heroFrame, 0, 0, W, H);
      tex.needsUpdate = true;
      return;
    }

    // ---- Sample Sites Showcase (fitted to CRT screen, left/right arrows, no scroll) ----
    g.fillStyle = '#09090b';
    g.fillRect(0, 0, W, H);

    // Top bar
    g.fillStyle = '#0d0c0d';
    g.fillRect(0, 0, W, 62);
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, 62);
    g.lineTo(W, 62);
    g.stroke();

    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(sec).padStart(2, '0');
    g.font = '600 15px monospace';
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.textAlign = 'left';
    g.fillText(`HOME  ·  ${hh}:${mm}:${ss}`, 36, 38);

    g.textAlign = 'center';
    g.fillStyle = '#f13f3a';
    g.font = '800 20px "Montserrat", sans-serif';
    g.fillText('AEROLATTEE', W / 2, 39);

    g.textAlign = 'right';
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.font = '600 15px monospace';
    g.fillText('WORK  ·  STUDIO  ·  CONTACT', W - 36, 38);

    // Fitted website snapshot in the center frame
    const frameX = 112, frameY = 82, frameW = W - 224, frameH = H - 178;
    const snap = sampleTextures[activeIdx];
    if (snap) {
      g.save();
      g.drawImage(snap, frameX, frameY, frameW, frameH);
      g.restore();
    } else {
      g.fillStyle = '#141214';
      g.fillRect(frameX, frameY, frameW, frameH);
    }
    g.strokeStyle = hoverZone === 'center' ? 'rgba(241,63,58,0.85)' : 'rgba(255,255,255,0.22)';
    g.lineWidth = hoverZone === 'center' ? 2 : 1;
    g.strokeRect(frameX, frameY, frameW, frameH);

    // Left '<' and Right '>' Arrow Marks on the sides of the screen
    const drawArrow = (cx, isRight, hovered) => {
      g.save();
      g.fillStyle = hovered ? 'rgba(241,63,58,0.22)' : 'rgba(255,255,255,0.05)';
      g.strokeStyle = hovered ? '#f13f3a' : 'rgba(255,255,255,0.38)';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, H / 2, 32, 0, Math.PI * 2);
      g.fill();
      g.stroke();

      g.strokeStyle = hovered ? '#ffffff' : 'rgba(255,255,255,0.88)';
      g.lineWidth = 3;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const dir = isRight ? 1 : -1;
      g.beginPath();
      g.moveTo(cx - dir * 5, H / 2 - 11);
      g.lineTo(cx + dir * 7, H / 2);
      g.lineTo(cx - dir * 5, H / 2 + 11);
      g.stroke();
      g.restore();
    };
    drawArrow(56, false, hoverZone === 'left');
    drawArrow(W - 56, true, hoverZone === 'right');

    // Bottom info bar
    const s = SAMPLES[activeIdx];
    g.fillStyle = '#0d0c0d';
    g.fillRect(0, H - 78, W, 78);
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, H - 78);
    g.lineTo(W, H - 78);
    g.stroke();

    g.textAlign = 'left';
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = '600 15px monospace';
    g.fillText(`0${activeIdx + 1} / 0${SAMPLES.length}`, 36, H - 34);

    g.textAlign = 'center';
    g.fillStyle = '#ffffff';
    g.font = '700 19px "Montserrat", sans-serif';
    g.fillText(s.title, W / 2, H - 42);
    g.fillStyle = 'rgba(255,255,255,0.62)';
    g.font = '500 13px monospace';
    g.fillText(`${s.tags}   ·   ${s.desc}`, W / 2, H - 18);

    g.textAlign = 'right';
    g.fillStyle = hoverZone === 'center' ? '#ffffff' : '#f13f3a';
    g.font = '700 15px monospace';
    g.fillText('VISIT SITE ↗', W - 36, H - 34);

    tex.needsUpdate = true;
  }

  function hitTest(uv) {
    const inBox = (b) => uv.x >= b.x0 && uv.x <= b.x1 && uv.y >= b.y0 && uv.y <= b.y1;
    if (inBox(HIT.leftArrow)) return 'left';
    if (inBox(HIT.rightArrow)) return 'right';
    if (inBox(HIT.visitBtn)) return 'center';
    return 'none';
  }

  return { tex, captureHero, draw, hitTest, dispose: () => tex.dispose() };
}

// ---- Architectural Studio Room behind the CRT monitor ----
function makeWoodFloorTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 512;
  const g = cv.getContext('2d');
  g.fillStyle = '#1d1714';
  g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 64) {
    g.fillStyle = (y / 64) % 2 === 0 ? 'rgba(255,235,215,0.03)' : 'rgba(0,0,0,0.08)';
    g.fillRect(0, y, 512, 62);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, y + 62, 512, 2);
  }
  for (let i = 0; i < 600; i++) {
    g.fillStyle = `rgba(255,220,190,${Math.random() * 0.025})`;
    g.fillRect(Math.random() * 512, Math.random() * 512, 40 + Math.random() * 120, 1);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 6);
  return t;
}

function buildStudioRoom(scene) {
  const roomGroup = new THREE.Group();
  const floorY = -1.43;

  // Dark warm oak floor receiving shadows
  const floorMat = new THREE.MeshStandardMaterial({
    map: makeWoodFloorTexture(),
    roughness: 0.72,
    metalness: 0.05,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(18, 16), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, floorY, -1.0);
  floor.receiveShadow = true;
  roomGroup.add(floor);

  // Back wall & left wall (warm charcoal-taupe studio plaster)
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0x262120,
    roughness: 0.92,
    metalness: 0.02,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x1a1716,
    roughness: 0.78,
  });

  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(18, 8), wallMat);
  backWall.position.set(0, floorY + 4.0, -3.4);
  backWall.receiveShadow = true;
  roomGroup.add(backWall);

  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(14, 8), wallMat);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.position.set(-4.2, floorY + 4.0, -1.0);
  leftWall.receiveShadow = true;
  roomGroup.add(leftWall);

  // Baseboard molding + subtle vertical architectural slats on back wall
  const baseboard = new THREE.Mesh(new THREE.BoxGeometry(18, 0.18, 0.06), trimMat);
  baseboard.position.set(0, floorY + 0.09, -3.37);
  roomGroup.add(baseboard);

  for (let x = -3.8; x <= 4.2; x += 0.55) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(0.035, 8, 0.03), trimMat);
    slat.position.set(x, floorY + 4.0, -3.38);
    roomGroup.add(slat);
  }

  // Minimalist framed artwork on back wall (right of the TV)
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x151312, roughness: 0.6 });
  const artMat = new THREE.MeshStandardMaterial({ color: 0x3a2622, roughness: 0.85 });
  const frame = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.48, 0.05), frameMat);
  frame.position.set(1.75, 0.55, -3.34);
  frame.castShadow = true;
  roomGroup.add(frame);
  const art = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 1.30), artMat);
  art.position.set(1.75, 0.55, -3.31);
  roomGroup.add(art);
  const artAccent = new THREE.Mesh(
    new THREE.CircleGeometry(0.26, 32),
    new THREE.MeshBasicMaterial({ color: 0xc94a38 }),
  );
  artAccent.position.set(1.75, 0.62, -3.308);
  roomGroup.add(artAccent);

  // Warm architectural floor lamp in the right corner
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 2.2, 12), trimMat);
  pole.position.set(2.65, floorY + 1.1, -2.55);
  roomGroup.add(pole);
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.28, 0.34, 24, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0xf4dec4,
      emissive: 0xffb36b,
      emissiveIntensity: 0.75,
      side: THREE.DoubleSide,
      roughness: 0.7,
    }),
  );
  shade.position.set(2.65, floorY + 2.22, -2.55);
  roomGroup.add(shade);

  const lampLight = new THREE.PointLight(0xffb570, 2.4, 8.5, 1.6);
  lampLight.position.set(2.55, floorY + 2.15, -2.45);
  roomGroup.add(lampLight);

  // Subtle warm wall-wash light behind the monitor
  const wallWash = new THREE.PointLight(0xd96b52, 1.4, 6.5, 1.8);
  wallWash.position.set(-0.4, 0.45, -2.2);
  roomGroup.add(wallWash);

  scene.add(roomGroup);
  return { floorMat };
}

// ---- CRT Web Audio Synthesizer + Smooth Ambient Studio Music ----
function createCrtAudio(audioCtrl) {
  if (!audioCtrl?.ctx) return null;
  const ctx = audioCtrl.ctx;
  let humOsc1 = null, humOsc2 = null, humGain = null;
  let padTimer = 0, padGain = null, padFilter = null, padRunning = false;
  const canPlay = () => !audioCtrl.silent && !audioCtrl.muted && ctx.state === 'running';

  function playThunk() {
    if (!canPlay()) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.16);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(audioCtrl.master);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  function playTick() {
    if (!canPlay()) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.045);
    g.gain.setValueAtTime(0.07, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g).connect(audioCtrl.master);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  function startStudioMusic() {
    if (padRunning) return;
    padRunning = true;
    audioCtrl.unlock?.();
    audioCtrl.setExploreMix?.(true);

    const now = ctx.currentTime;
    padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 1150;
    padFilter.Q.value = 0.7;

    padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0.0001, now);
    padGain.gain.linearRampToValueAtTime(audioCtrl.silent ? 0 : 0.34, now + 1.4);
    padFilter.connect(padGain);
    padGain.connect(audioCtrl.musicAnalyser || audioCtrl.master);

    // Warm lush lo-fi / ambient Rhodes progression: Fmaj7 -> Em7 -> Dm9 -> Cmaj7
    const chords = [
      [174.61, 220.00, 261.63, 329.63], // Fmaj7
      [164.81, 196.00, 246.94, 293.66], // Em7
      [146.83, 174.61, 220.00, 329.63], // Dm9
      [130.81, 164.81, 196.00, 246.94], // Cmaj7
    ];
    let step = 0;

    const triggerChord = () => {
      if (!padRunning) return;
      const t0 = ctx.currentTime;
      const notes = chords[step % chords.length];
      step++;
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const ng = ctx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        osc.detune.setValueAtTime((idx % 2 ? 1 : -1) * 4, t0);
        ng.gain.setValueAtTime(0.0001, t0);
        ng.gain.linearRampToValueAtTime(idx === 0 ? 0.14 : 0.09, t0 + 0.9);
        ng.gain.exponentialRampToValueAtTime(0.0008, t0 + 4.2);
        osc.connect(ng).connect(padFilter);
        osc.start(t0);
        osc.stop(t0 + 4.3);
      });
    };

    triggerChord();
    padTimer = setInterval(triggerChord, 3800);
  }

  function stopStudioMusic() {
    if (!padRunning) return;
    padRunning = false;
    clearInterval(padTimer);
    audioCtrl.setExploreMix?.(false);
    if (padGain) {
      try {
        const now = ctx.currentTime;
        padGain.gain.cancelScheduledValues(now);
        padGain.gain.setValueAtTime(padGain.gain.value, now);
        padGain.gain.linearRampToValueAtTime(0.0001, now + 0.9);
      } catch {}
    }
  }

  function startHum() {
    if (humGain) return;
    const now = ctx.currentTime;
    humGain = ctx.createGain();
    humGain.gain.setValueAtTime(0.0001, now);
    humGain.gain.linearRampToValueAtTime(audioCtrl.muted || audioCtrl.silent ? 0 : 0.014, now + 0.8);
    humGain.connect(audioCtrl.master);
    humOsc1 = ctx.createOscillator();
    humOsc1.type = 'sine';
    humOsc1.frequency.value = 60;
    humOsc2 = ctx.createOscillator();
    humOsc2.type = 'triangle';
    humOsc2.frequency.value = 120;
    const g2 = ctx.createGain();
    g2.gain.value = 0.22;
    humOsc1.connect(humGain);
    humOsc2.connect(g2).connect(humGain);
    humOsc1.start();
    humOsc2.start();
  }

  function stopHum() {
    if (!humGain) return;
    try {
      const now = ctx.currentTime;
      humGain.gain.cancelScheduledValues(now);
      humGain.gain.linearRampToValueAtTime(0.0001, now + 0.25);
      humOsc1?.stop(now + 0.28);
      humOsc2?.stop(now + 0.28);
    } catch {}
    humOsc1 = humOsc2 = humGain = null;
  }

  return { playThunk, playTick, startHum, stopHum, startStudioMusic, stopStudioMusic };
}

// ---- Main Controller ----
export function createExploreController({ creature, audio, grainUrl }) {
  const html = document.documentElement;
  const ui = document.getElementById('explore-ui');
  const backBtn = document.getElementById('explore-back');
  const prevBtn = document.getElementById('explore-prev');
  const nextBtn = document.getElementById('explore-next');
  const fadeLayer = document.getElementById('explore-fade');
  const previewModal = document.getElementById('explore-preview');
  const previewFrame = document.getElementById('explore-preview-frame');
  const previewClose = document.getElementById('explore-preview-close');
  const fallbackGrid = document.getElementById('explore-fallback');

  let active = false, transitioning = false, rafId = 0;
  let room = null;
  let activeIdx = 0;

  function populateDomLists() {
    const a11yList = document.getElementById('explore-a11y-list');
    if (a11yList && !a11yList.children.length) {
      SAMPLES.forEach((s) => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = s.url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = `${s.title} — ${s.desc}`;
        a.setAttribute('aria-label', `${s.title}: ${s.desc} (${s.tags})`);
        li.appendChild(a);
        a11yList.appendChild(li);
      });
    }
    if (fallbackGrid && !fallbackGrid.querySelector('.fb-card')) {
      const wrap = fallbackGrid.querySelector('.fb-grid');
      SAMPLES.forEach((s) => {
        const card = document.createElement('a');
        card.className = 'fb-card';
        card.href = s.url;
        card.target = '_blank';
        card.rel = 'noopener';
        const poster = getFallbackPosterUrl(s);
        card.innerHTML = `<img src="${s.image}" onerror="this.onerror=null;this.src='${poster}'" alt="${s.title}"><strong>${s.title}</strong><span>${s.desc}</span><small>${s.tags}</small>`;
        wrap.appendChild(card);
      });
    }
  }

  function openSample(sample) {
    if (sample.mode === 'preview' && previewModal && previewFrame) {
      previewFrame.src = sample.url;
      previewModal.hidden = false;
      previewClose?.focus();
    } else {
      window.open(sample.url, '_blank', 'noopener');
    }
  }

  previewClose?.addEventListener('click', () => {
    previewModal.hidden = true;
    previewFrame.src = 'about:blank';
  });

  async function buildRoom(onFirstFrame) {
    const renderer = creature.renderer;
    const prevShadows = renderer.shadowMap.enabled;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const envRT = buildStudioEnv(renderer);
    const grainTex = new THREE.TextureLoader().load(grainUrl);
    grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping;

    const screenUI = createScreenUI(THREE);
    creature.renderNow?.();
    screenUI.captureHero(renderer.domElement);

    const crtMat = new THREE.ShaderMaterial({
      uniforms: {
        uScreenTex: { value: screenUI.tex },
        uGrainTex: { value: grainTex },
        uTime: { value: 0 },
        uPower: { value: 1.0 },
        uStatic: { value: 0.0 },
        uCurvature: { value: TUNING.CRT.curvature },
        uScanline: { value: TUNING.CRT.scanline },
        uAberration: { value: TUNING.CRT.aberration },
        uFlicker: { value: TUNING.CRT.flicker },
        uGrain: { value: TUNING.CRT.grain },
        uEffectsMix: { value: REDUCED ? 1.0 : 0.0 },
        uLowFx: { value: LOW_FX ? 1.0 : 0.0 },
        uReduced: { value: REDUCED ? 1.0 : 0.0 },
        uRes: { value: new THREE.Vector2(TUNING.CRT.resW, TUNING.CRT.resH) },
      },
      vertexShader: CRT_VERT,
      fragmentShader: CRT_FRAG,
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x161312);
    scene.fog = new THREE.FogExp2(0x161312, 0.055);
    scene.environment = envRT.texture;

    buildStudioRoom(scene);

    const { group: monitor, screenMesh, ledMat } = await loadOrBuildMonitor(crtMat);
    scene.add(monitor);

    // Studio key light (upper-left) with soft shadows + cool rim light (right) + screen glow
    const keyLight = new THREE.DirectionalLight(0xfff2e4, 0.0);
    keyLight.position.set(-2.5, 2.8, 2.6);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.bias = -0.0004;
    const rimLight = new THREE.DirectionalLight(0x9ec0eb, 0.0);
    rimLight.position.set(2.8, 1.4, -1.3);
    const ambLight = new THREE.AmbientLight(0x1e1d1f, 0.35);
    const screenGlow = new THREE.PointLight(0xd9483b, 0.35, 1.6);
    screenGlow.position.set(0, 0.11, 0.36);
    scene.add(keyLight, rimLight, ambLight, screenGlow);

    let dustPts = null;
    if (!LOW_FX) {
      const mobile = innerWidth < 760;
      const count = mobile ? 24 : 60;
      const dGeo = new THREE.BufferGeometry();
      const dPos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        dPos.set([(Math.random() - 0.5) * 3.4, (Math.random() - 0.3) * 2.4, (Math.random() - 0.5) * 2.6], i * 3);
      }
      dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
      dustPts = new THREE.Points(dGeo, new THREE.PointsMaterial({
        color: 0xd9c8be,
        size: 0.016,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      }));
      scene.add(dustPts);
    }

    const cam = new THREE.PerspectiveCamera(TUNING.CAMERA.fov, innerWidth / innerHeight, 0.05, 30);
    const endPos = new THREE.Vector3(...TUNING.CAMERA.pos);
    const endTarget = new THREE.Vector3(...TUNING.CAMERA.target);
    const screenCenter = new THREE.Vector3(...TUNING.CAMERA.screenCenter);

    // Distance where the 1.20x0.90m CRT screen completely covers the viewport at t=0
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(TUNING.CAMERA.fov / 2));
    const getStartPos = () => {
      const distH = (0.90 / 2) / tanHalf;
      const distW = (1.20 / 2) / (tanHalf * Math.max(0.4, cam.aspect));
      return screenCenter.clone().add(new THREE.Vector3(0, 0, Math.min(distH, distW) + 0.042));
    };
    let startPos = getStartPos();

    let zoomOutT = REDUCED ? 1 : 0;
    let screenMode = REDUCED ? 'samples' : 'hero';
    let staticT = 0;
    let hoverZone = 'none';
    let ptrX = 0, ptrY = 0;
    let zoomInT = 0, zoomingSample = null;
    let reversing = false;
    const crtAudio = createCrtAudio(audio);
    crtAudio?.startStudioMusic();
    let switchedToSamples = REDUCED;

    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();

    function stepSample(delta) {
      activeIdx = (activeIdx + delta + SAMPLES.length) % SAMPLES.length;
      staticT = 1.0;
      crtAudio?.playTick();
    }

    function updateHover(clientX, clientY) {
      if (screenMode !== 'samples') { hoverZone = 'none'; return; }
      ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
      raycaster.setFromCamera(ndc, cam);
      const hits = raycaster.intersectObject(screenMesh, false);
      hoverZone = hits.length && hits[0].uv ? screenUI.hitTest(hits[0].uv) : 'none';
      renderer.domElement.style.cursor = hoverZone !== 'none' ? 'pointer' : 'default';
    }

    const onPointerMove = (e) => {
      if (!active) return;
      ptrX = (e.clientX / innerWidth) * 2 - 1;
      ptrY = -((e.clientY / innerHeight) * 2 - 1);
      updateHover(e.clientX, e.clientY);
    };
    const onPointerUp = (e) => {
      if (!active || zoomingSample || e.target.closest('#explore-ui button, #explore-preview')) return;
      updateHover(e.clientX, e.clientY);
      if (hoverZone === 'left') stepSample(-1);
      else if (hoverZone === 'right') stepSample(1);
      else if (hoverZone === 'center') {
        zoomingSample = SAMPLES[activeIdx];
        zoomInT = 0;
      }
    };
    const onKeyDown = (e) => {
      if (!active || zoomingSample) return;
      if (e.key === 'ArrowRight') stepSample(1);
      else if (e.key === 'ArrowLeft') stepSample(-1);
      else if (e.key === 'Enter' && screenMode === 'samples') {
        zoomingSample = SAMPLES[activeIdx];
        zoomInT = 0;
      }
    };
    const onResize = () => {
      const w = innerWidth, h = innerHeight;
      const dpr = Math.min(devicePixelRatio, w < 760 ? 1.5 : 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      cam.aspect = w / Math.max(1, h);
      cam.updateProjectionMatrix();
      startPos = getStartPos();
    };

    const onPrevClick = () => stepSample(-1);
    const onNextClick = () => stepSample(1);
    prevBtn?.addEventListener('click', onPrevClick);
    nextBtn?.addEventListener('click', onNextClick);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    onResize();

    let elapsed = 0;
    let lastT = performance.now();

    function tick(now) {
      if (!active) return;
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastT) / 1000);
      lastT = now;
      elapsed += dt;

      // Zoom-out reveal progression
      if (!reversing && !REDUCED && zoomOutT < 1) {
        zoomOutT = Math.min(1, zoomOutT + dt / (TUNING.TIMING.zoomOutMs / 1000));
        if (zoomOutT >= 0.96 && !switchedToSamples) {
          switchedToSamples = true;
          screenMode = 'samples';
          staticT = 1.0;
          crtAudio?.playThunk();
          crtAudio?.startHum();
        }
      }

      if (staticT > 0) {
        staticT = Math.max(0, staticT - dt / (TUNING.TIMING.channelSwitchMs / 1000));
      }

      // Smooth cubic ease-in-out for zoom-out reveal
      const ezOut = zoomOutT < 0.5
        ? 4 * zoomOutT * zoomOutT * zoomOutT
        : 1 - Math.pow(-2 * zoomOutT + 2, 3) / 2;

      // Studio lights fade up as camera reveals the CRT monitor
      const lightMix = Math.max(0, (ezOut - 0.18) / 0.82);
      keyLight.intensity = 2.35 * lightMix;
      rimLight.intensity = 1.25 * lightMix;
      if (ledMat) ledMat.emissiveIntensity = 1.6 * lightMix;

      // Camera interpolation: flush screen -> low-angle 3/4 view (+ responsive portrait Z)
      const mobile = cam.aspect < 1.0;
      const targetEndPos = endPos.clone().add(new THREE.Vector3(mobile ? 0.88 : 0, mobile ? 0.25 : 0, mobile ? TUNING.CAMERA.mobileZBoost : 0));
      const curPos = startPos.clone().lerp(targetEndPos, ezOut);
      const curTarget = screenCenter.clone().lerp(endTarget, ezOut);

      // Gentle drift + pointer parallax once zoomed out
      const maxPar = THREE.MathUtils.degToRad(mobile ? 0.9 : TUNING.CAMERA.parallaxDeg) * ezOut;
      const drift = REDUCED ? 0 : THREE.MathUtils.degToRad(TUNING.CAMERA.idleDriftDeg) * Math.sin(elapsed * 0.45) * ezOut;
      curPos.x += ptrX * maxPar * 1.4 + drift;
      curPos.y += ptrY * maxPar * 0.8;

      // Zoom into screen when clicking active sample
      if (zoomingSample) {
        zoomInT = Math.min(1, zoomInT + dt / (TUNING.TIMING.zoomInMs / 1000));
        const ezIn = zoomInT * zoomInT * (3 - 2 * zoomInT);
        curPos.lerp(startPos, ezIn);
        curTarget.lerp(screenCenter, ezIn);
        if (zoomInT >= 1) {
          const s = zoomingSample;
          zoomingSample = null;
          zoomInT = 0;
          openSample(s);
        }
      }

      cam.position.copy(curPos);
      cam.lookAt(curTarget);
      if (dustPts && !REDUCED) dustPts.rotation.y = elapsed * 0.02;

      // Update offscreen CRT texture + shader uniforms
      screenUI.draw(screenMode, activeIdx, hoverZone);
      crtMat.uniforms.uTime.value = elapsed;
      crtMat.uniforms.uStatic.value = staticT;
      crtMat.uniforms.uEffectsMix.value = zoomingSample ? 1.0 - zoomInT : ezOut;

      renderer.render(scene, cam);
    }

    // Paint Frame 0 synchronously before hiding the frozen hero DOM -> zero blink
    screenUI.draw(screenMode, activeIdx, hoverZone);
    cam.position.copy(startPos);
    cam.lookAt(screenCenter);
    renderer.render(scene, cam);
    onFirstFrame?.();

    rafId = requestAnimationFrame(tick);

    function reverseAndDispose() {
      return new Promise((resolve) => {
        reversing = true;
        // 1. Flicker & switch TV back from samples to frozen hero
        staticT = 1.0;
        screenMode = 'hero';
        crtAudio?.playTick();
        crtAudio?.stopHum();
        crtAudio?.stopStudioMusic();

        const startZoom = zoomOutT;
        const t0 = performance.now();
        const flickerWait = REDUCED ? 0 : 260;
        const zoomDur = REDUCED ? 120 : Math.round(TUNING.TIMING.zoomOutMs * 0.72);

        function step(now) {
          const el = now - t0;
          if (el < flickerWait) {
            staticT = 1.0 - (el / flickerWait) * 0.6;
            crtMat.uniforms.uStatic.value = staticT;
            screenUI.draw('hero', activeIdx, 'none');
            renderer.render(scene, cam);
            requestAnimationFrame(step);
            return;
          }
          const k = Math.min(1, (el - flickerWait) / zoomDur);
          const ez = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
          zoomOutT = startZoom * (1 - ez);
          staticT = Math.max(0, staticT - 0.08);
          crtMat.uniforms.uStatic.value = staticT;
          crtMat.uniforms.uEffectsMix.value = zoomOutT;

          const lightMix = Math.max(0, (zoomOutT - 0.18) / 0.82);
          keyLight.intensity = 2.35 * lightMix;
          rimLight.intensity = 1.25 * lightMix;
          if (ledMat) ledMat.emissiveIntensity = 1.6 * lightMix;

          const mobile = cam.aspect < 1.0;
          const targetEndPos = endPos.clone().add(new THREE.Vector3(mobile ? 0.88 : 0, mobile ? 0.25 : 0, mobile ? TUNING.CAMERA.mobileZBoost : 0));
          cam.position.copy(startPos).lerp(targetEndPos, zoomOutT);
          cam.lookAt(screenCenter.clone().lerp(endTarget, zoomOutT));
          screenUI.draw('hero', activeIdx, 'none');
          renderer.render(scene, cam);

          if (k < 1) requestAnimationFrame(step);
          else {
            cancelAnimationFrame(rafId);
            prevBtn?.removeEventListener('click', onPrevClick);
            nextBtn?.removeEventListener('click', onNextClick);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
            window.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('resize', onResize);
            renderer.domElement.style.cursor = '';
            renderer.shadowMap.enabled = prevShadows;
            screenUI.dispose();
            envRT.dispose();
            grainTex.dispose();
            crtMat.dispose();
            scene.traverse((o) => {
              if (o.isMesh || o.isPoints) {
                o.geometry?.dispose();
                if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
                else o.material?.dispose();
              }
            });
            resolve();
          }
        }
        requestAnimationFrame(step);
      });
    }

    return { reverseAndDispose };
  }

  async function enter(btnEl, { pushHash = true } = {}) {
    if (active || transitioning) return;
    transitioning = true;
    audio?.unlock?.();
    populateDomLists();

    if (!creature?.renderer) {
      html.classList.add('is-explore', 'is-explore-nowebgl');
      if (fallbackGrid) fallbackGrid.hidden = false;
      if (ui) ui.hidden = false;
      if (pushHash && location.hash !== '#explore') history.pushState({ explore: true }, '', '#explore');
      active = true;
      transitioning = false;
      return;
    }

    // Freeze the hero right where it is, render Frame 0 of the CRT room, then swap
    creature.pause();
    active = true;
    room = await buildRoom(() => {
      html.classList.add('is-explore');
      if (ui) ui.hidden = false;
    });
    if (pushHash && location.hash !== '#explore') history.pushState({ explore: true }, '', '#explore');
    transitioning = false;
    backBtn?.focus();
  }

  async function exit({ pushHash = true } = {}) {
    if (!active || transitioning) return;
    transitioning = true;

    if (!creature?.renderer) {
      if (fallbackGrid) fallbackGrid.hidden = true;
      if (ui) ui.hidden = true;
      html.classList.remove('is-explore', 'is-explore-nowebgl');
      if (pushHash && location.hash === '#explore') history.back();
      active = false;
      transitioning = false;
      return;
    }

    if (room) {
      await room.reverseAndDispose();
      room = null;
    }

    active = false;
    if (ui) ui.hidden = true;
    html.classList.remove('is-explore');
    creature.resume();
    if (pushHash && location.hash === '#explore') {
      history.replaceState(null, '', location.pathname + location.search);
    }
    transitioning = false;
  }

  backBtn?.addEventListener('click', () => exit());
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && active && previewModal?.hidden !== false) exit();
  });
  addEventListener('hashchange', () => {
    if (location.hash === '#explore' && !active) enter(null, { pushHash: false });
    else if (location.hash !== '#explore' && active) exit({ pushHash: false });
  });

  return { enter, exit, isActive: () => active };
}
