// Currently disabled: fog and fluid displacement are removed from the active scene.
// Water for the fog (owner, 29.10.2026: "the fog must behave like water and
// flow back, as on our spongedigital site"). The same grid fluid as
// spongedigital.eu's wipe.js — Navier–Stokes after Stam (GPU Gems 38):
// splat → curl → vorticity → divergence → pressure → subtract gradient →
// advect — here on three.js render targets.
//
// What the fog reads is not dye but a displacement field: every step it is
// carried by the flow, the flow adds to it, and it relaxes back to zero. The
// fog is sampled from (point − displacement), so the hand pushes it aside,
// it swirls, and then it runs back into place — nothing is erased.
//
//   const flow = new Flow(renderer);
//   flow.push(x, y, dx, dy)   // uv 0..1, y up; the pointer's move this frame
//   flow.step(dt)             // once per frame, before the scene renders
//   flow.texture              // RG = displacement in screen uv
import * as THREE from 'three';

const VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const HEAD = /* glsl */ `precision highp float; varying vec2 vUv; uniform vec2 uTexel;`;

const FS = {
  splat: HEAD + /* glsl */ `
    uniform sampler2D uTarget; uniform float uAspect, uRadius; uniform vec2 uPoint; uniform vec3 uColor;
    void main(){
      vec2 p = vUv - uPoint; p.x *= uAspect;
      gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + exp(-dot(p, p) / uRadius) * uColor, 1.0);
    }`,
  curl: HEAD + /* glsl */ `
    uniform sampler2D uVelocity;
    void main(){
      float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).y;
      float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).y;
      float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).x;
      float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).x;
      gl_FragColor = vec4(0.5 * (R - L - T + B), 0.0, 0.0, 1.0);
    }`,
  vort: HEAD + /* glsl */ `
    uniform sampler2D uVelocity, uCurl; uniform float uStrength, uDt;
    void main(){
      float L = texture2D(uCurl, vUv - vec2(uTexel.x, 0.0)).x;
      float R = texture2D(uCurl, vUv + vec2(uTexel.x, 0.0)).x;
      float T = texture2D(uCurl, vUv + vec2(0.0, uTexel.y)).x;
      float B = texture2D(uCurl, vUv - vec2(0.0, uTexel.y)).x;
      float C = texture2D(uCurl, vUv).x;
      vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
      f = f / (length(f) + 1e-4) * uStrength * C;
      gl_FragColor = vec4(texture2D(uVelocity, vUv).xy + f * uDt, 0.0, 1.0);
    }`,
  div: HEAD + /* glsl */ `
    uniform sampler2D uVelocity;
    void main(){
      float L = texture2D(uVelocity, vUv - vec2(uTexel.x, 0.0)).x;
      float R = texture2D(uVelocity, vUv + vec2(uTexel.x, 0.0)).x;
      float T = texture2D(uVelocity, vUv + vec2(0.0, uTexel.y)).y;
      float B = texture2D(uVelocity, vUv - vec2(0.0, uTexel.y)).y;
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
    }`,
  press: HEAD + /* glsl */ `
    uniform sampler2D uPressure, uDivergence;
    void main(){
      float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
      float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
      float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
      float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
      gl_FragColor = vec4((L + R + B + T - texture2D(uDivergence, vUv).x) * 0.25, 0.0, 0.0, 1.0);
    }`,
  grad: HEAD + /* glsl */ `
    uniform sampler2D uPressure, uVelocity;
    void main(){
      float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
      float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
      float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
      float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
      gl_FragColor = vec4(texture2D(uVelocity, vUv).xy - vec2(R - L, T - B) * 0.5, 0.0, 1.0);
    }`,
  advect: HEAD + /* glsl */ `
    uniform sampler2D uVelocity, uSource; uniform float uDt, uDiss;
    void main(){
      vec2 coord = vUv - uDt * texture2D(uVelocity, vUv).xy * uTexel;
      gl_FragColor = uDiss * texture2D(uSource, coord);
    }`,
  // The displacement: carried by the flow, fed by it, relaxing to zero.
  disp: HEAD + /* glsl */ `
    uniform sampler2D uVelocity, uDisp; uniform float uDt, uRelax, uGain;
    void main(){
      vec2 v = texture2D(uVelocity, vUv).xy;
      vec2 d = texture2D(uDisp, vUv - uDt * v * uTexel).xy;
      gl_FragColor = vec4((d + v * uTexel * uDt * uGain) * uRelax, 0.0, 1.0);
    }`,
};

// Numbers: the eu wipe's, retuned for fog — a wider, softer hand, more swirl,
// a slower settle, and a displacement that takes about three seconds to run
// back into place.
const CFG = {
  size: 128,
  velDiss: 0.975,     // per 1/60 s
  curl: 5,           // was 14: the swirl folded the fog into teeth
  pressIters: 16,
  radius: 2.2e-3,
  force: 1900,
  gain: 1.0,
  relax: 0.982,       // displacement per 1/60 s
};

export class Flow {
  constructor(renderer) {
    this.r = renderer;
    const S = CFG.size;
    const opts = {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
    };
    const rt = () => new THREE.WebGLRenderTarget(S, S, opts);
    const pair = () => { const o = { a: rt(), b: rt() }; o.swap = () => { const t = o.a; o.a = o.b; o.b = t; }; return o; };
    this.vel = pair(); this.press = pair(); this.disp = pair();
    this.curlRT = rt(); this.divRT = rt();
    this.texel = new THREE.Vector2(1 / S, 1 / S);
    this.scene = new THREE.Scene();
    this.cam = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.m = {};
    for (const k of Object.keys(FS)) {
      this.m[k] = new THREE.ShaderMaterial({
        vertexShader: VS, fragmentShader: FS[k], depthTest: false, depthWrite: false,
        uniforms: {
          uTexel: { value: this.texel }, uTarget: { value: null }, uAspect: { value: 1 }, uRadius: { value: CFG.radius },
          uPoint: { value: new THREE.Vector2() }, uColor: { value: new THREE.Vector3() },
          uVelocity: { value: null }, uCurl: { value: null }, uStrength: { value: CFG.curl }, uDt: { value: 0.016 },
          uPressure: { value: null }, uDivergence: { value: null }, uSource: { value: null }, uDiss: { value: 1 },
          uDisp: { value: null }, uRelax: { value: 1 }, uGain: { value: CFG.gain },
        },
      });
    }
    for (const t of [this.vel.a, this.vel.b, this.press.a, this.press.b, this.disp.a, this.disp.b, this.curlRT, this.divRT]) this.clear(t);
    this.queue = [];
    this.aspect = 1;
    this.quiet = 0;
  }

  clear(t) {
    const prev = this.r.getRenderTarget();
    this.r.setRenderTarget(t);
    this.r.setClearColor(0x000000, 0);
    this.r.clear(true, false, false);
    this.r.setRenderTarget(prev);
  }

  run(mat, dst) {
    this.quad.material = mat;
    this.r.setRenderTarget(dst);
    this.r.render(this.scene, this.cam);
  }

  // A stroke from (x, y) moved by (dx, dy), in screen uv with y up.
  push(x, y, dx, dy) {
    this.queue.push([x, y, dx * CFG.force, dy * CFG.force]);
    this.quiet = 0;
  }

  get texture() { return this.disp.a.texture; }

  step(dt, aspect) {
    // Idle long enough and the field is flat: skip the work.
    this.quiet += dt;
    if (this.quiet > 6) return;
    const r = this.r, m = this.m;
    const prevTarget = r.getRenderTarget(), prevClear = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha();
    const autoClear = r.autoClear;
    r.autoClear = false;
    const k = dt * 60;

    for (const [x, y, fx, fy] of this.queue) {
      const u = m.splat.uniforms;
      u.uTarget.value = this.vel.a.texture; u.uAspect.value = aspect; u.uRadius.value = CFG.radius;
      u.uPoint.value.set(x, y); u.uColor.value.set(fx, fy, 0);
      this.run(m.splat, this.vel.b); this.vel.swap();
    }
    this.queue.length = 0;

    m.curl.uniforms.uVelocity.value = this.vel.a.texture;
    this.run(m.curl, this.curlRT);
    m.vort.uniforms.uVelocity.value = this.vel.a.texture; m.vort.uniforms.uCurl.value = this.curlRT.texture; m.vort.uniforms.uDt.value = dt;
    this.run(m.vort, this.vel.b); this.vel.swap();

    m.div.uniforms.uVelocity.value = this.vel.a.texture;
    this.run(m.div, this.divRT);
    this.clear(this.press.a);
    for (let i = 0; i < CFG.pressIters; i++) {
      m.press.uniforms.uPressure.value = this.press.a.texture; m.press.uniforms.uDivergence.value = this.divRT.texture;
      this.run(m.press, this.press.b); this.press.swap();
    }
    m.grad.uniforms.uPressure.value = this.press.a.texture; m.grad.uniforms.uVelocity.value = this.vel.a.texture;
    this.run(m.grad, this.vel.b); this.vel.swap();

    m.advect.uniforms.uVelocity.value = this.vel.a.texture; m.advect.uniforms.uSource.value = this.vel.a.texture;
    m.advect.uniforms.uDt.value = dt; m.advect.uniforms.uDiss.value = Math.pow(CFG.velDiss, k);
    this.run(m.advect, this.vel.b); this.vel.swap();

    m.disp.uniforms.uVelocity.value = this.vel.a.texture; m.disp.uniforms.uDisp.value = this.disp.a.texture;
    m.disp.uniforms.uDt.value = dt; m.disp.uniforms.uRelax.value = Math.pow(CFG.relax, k);
    this.run(m.disp, this.disp.b); this.disp.swap();

    r.autoClear = autoClear;
    r.setClearColor(prevClear, prevAlpha);
    r.setRenderTarget(prevTarget);
  }
}
