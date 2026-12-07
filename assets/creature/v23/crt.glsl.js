// CRT screen shaders: barrel distortion, scanlines, shadow mask, edge chromatic
// aberration, rolling brightness band, grain texture, diagonal glass glare,
// channel-switch static pulse, and CRT power-on/off sequence.

export const CRT_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mv.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mv;
  }
`;

export const CRT_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uScreenTex;
  uniform sampler2D uGrainTex;
  uniform float uTime;
  uniform float uPower;       // 0.0 = off, 1.0 = full screen
  uniform float uStatic;      // 0..1 channel-switch static snow & roll
  uniform float uCurvature;   // barrel distortion strength (interpolated during zoom-out)
  uniform float uScanline;    // ~0.12-0.15
  uniform float uAberration;  // edge chromatic aberration
  uniform float uFlicker;     // subtle phosphor flicker
  uniform float uGrain;       // grain overlay strength
  uniform float uEffectsMix;  // 0 when zoomed flush to viewport, 1 when zoomed out
  uniform float uLowFx;       // 1.0 disables aberration/rolling/flicker
  uniform float uReduced;     // 1.0 disables flicker/rolling motion
  uniform vec2 uRes;          // offscreen target resolution

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewPos;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  vec2 barrel(vec2 uv, float k) {
    vec2 c = uv * 2.0 - 1.0;
    float r2 = dot(c, c);
    c *= 1.0 + k * r2;
    return c * 0.5 + 0.5;
  }

  void main() {
    vec2 uv = barrel(vUv, uCurvature * uEffectsMix);

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      gl_FragColor = vec4(0.012, 0.012, 0.014, 1.0);
      return;
    }

    float p = clamp(uPower, 0.0, 1.0);
    if (p <= 0.001) {
      gl_FragColor = vec4(0.012, 0.012, 0.014, 1.0);
      return;
    }

    float horizOpen = smoothstep(0.0, 0.35, p);
    float vertOpen = smoothstep(0.32, 0.92, p);
    vec2 c = uv - 0.5;
    float halfW = mix(0.015, 0.52, horizOpen);
    float halfH = mix(0.006, 0.52, vertOpen);
    float beamMask = smoothstep(halfW, halfW - 0.012, abs(c.x))
                   * smoothstep(halfH, halfH - 0.010, abs(c.y));

    // Sample screen texture with edge-weighted chromatic aberration
    float edgeR = length(c) * 2.0;
    float ab = (uLowFx > 0.5) ? 0.0 : uAberration * uEffectsMix * pow(edgeR, 1.8);
    vec2 abDir = normalize(c + vec2(1e-5)) * ab;
    vec3 col;
    col.r = texture2D(uScreenTex, clamp(uv + abDir, 0.001, 0.999)).r;
    col.g = texture2D(uScreenTex, uv).g;
    col.b = texture2D(uScreenTex, clamp(uv - abDir, 0.001, 0.999)).b;

    // Channel-switch static snow & horizontal tear
    if (uStatic > 0.005) {
      float tear = (hash(vec2(floor(uv.y * 90.0), floor(uTime * 48.0))) - 0.5) * 0.08 * uStatic;
      vec3 torn = texture2D(uScreenTex, vec2(fract(uv.x + tear), uv.y)).rgb;
      float snow = hash(uv * uRes + vec2(uTime * 317.0, uTime * 193.0));
      col = mix(torn, vec3(snow * 0.85 + 0.05), uStatic * 0.72);
    }

    // Subtle scanlines (fade in as camera zooms out)
    float scan = sin(uv.y * uRes.y * 1.1) * 0.5 + 0.5;
    col *= 1.0 - (uScanline * uEffectsMix) * (1.0 - scan);

    // Subtle RGB phosphor triad shadow mask
    float triad = mod(floor(uv.x * uRes.x * 0.85), 3.0);
    vec3 maskCol = triad < 0.5 ? vec3(1.035, 0.965, 0.965)
                 : triad < 1.5 ? vec3(0.965, 1.035, 0.965)
                               : vec3(0.965, 0.965, 1.035);
    col *= mix(vec3(1.0), maskCol, 0.28 * uEffectsMix);

    // Faint flicker & rolling brightness band
    if (uLowFx < 0.5 && uReduced < 0.5) {
      float flick = 1.0 + (sin(uTime * 54.0) * 0.5 + sin(uTime * 17.3) * 0.5) * uFlicker * uEffectsMix;
      float band = smoothstep(0.18, 0.0, abs(fract(uv.y - uTime * 0.12) - 0.5));
      col *= flick + band * 0.035 * uEffectsMix;
    }

    // Power-on hot phosphor line flash
    float lineFlash = (1.0 - vertOpen) * smoothstep(0.025, 0.0, abs(c.y)) * smoothstep(halfW, halfW - 0.012, abs(c.x));
    col = col * beamMask + vec3(1.0, 0.84, 0.80) * lineFlash * 1.8;

    // Site grain texture
    vec2 gUv = uv * vec2(4.0, 3.0) + vec2(fract(uTime * 1.7), fract(uTime * 2.3));
    float gr = texture2D(uGrainTex, gUv).r;
    col += (gr - 0.5) * uGrain * uEffectsMix;

    // Soft edge vignette
    float vig = smoothstep(1.38, 0.48, edgeR);
    col *= mix(1.0, mix(0.48, 1.0, vig), uEffectsMix);

    // Diagonal glass glare / reflection streak across top-left
    float diag = (vUv.x * 0.72 + (1.0 - vUv.y) * 0.68);
    float streak1 = smoothstep(0.26, 0.10, abs(diag - 0.34)) * smoothstep(0.9, 0.1, vUv.x) * smoothstep(0.1, 0.9, vUv.y);
    float streak2 = smoothstep(0.08, 0.02, abs(diag - 0.22)) * smoothstep(0.7, 0.1, vUv.x) * smoothstep(0.2, 0.9, vUv.y);
    vec3 viewDir = normalize(vViewPos);
    float fresnel = pow(1.0 - max(dot(normalize(vNormal), viewDir), 0.0), 2.8);
    col += vec3(0.92, 0.94, 0.98) * (streak1 * 0.065 + streak2 * 0.04 + fresnel * 0.035) * uEffectsMix;

    gl_FragColor = vec4(col, 1.0);
  }
`;
