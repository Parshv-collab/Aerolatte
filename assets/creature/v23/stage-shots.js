// Framing and head-turn numbers shared by the live scene and the cull stand.
// One place: if the shot moves here, the crop has to be redone (cull.html →
// tools/crop.mjs), otherwise the cut edge of the model walks into the frame.

// The part of the source clip we play, ping-pong. 0–4 s is the creature
// turning its head to camera by itself; the cursor does that job instead.
export const LOOK = {
  from: 4,
  to: 18.2,
  // Limits of the cursor turn, radians, and how it is shared down the neck:
  // the head turns most, the base of the neck least, so it reads as a living
  // neck and not a head on a pivot.
  yaw: 0.6,
  pitch: 0.3,
  chain: [
    ['Neck_01_07', 0.25],
    ['Neck_02_08', 0.35],
    ['Head_09', 0.4],
  ],
};

// cam: camera offset from the aim point, metres, world axes.
// aim: aim point offset from the head bone.
// The camera follows the head softly, so these hold the composition while the
// clip sways the body around.
// TOWARD turns both offsets about the head, towards the creature's face
// (owner, 28.10.2026: 17°, then "more, another 15–20" → 35°).
const TOWARD = (35 * Math.PI) / 180;
const swing = ([x, y, z]) => {
  const r = Math.hypot(x, z), a = Math.atan2(z, x) + TOWARD;
  return [r * Math.cos(a), y, r * Math.sin(a)];
};
// dist scales the camera offset (owner: "smaller by 10–15 %"); shift moves the
// picture on screen as a fraction of the frame, +x right, +y down (owner:
// "a little down and right"), through the camera's view offset, so the
// perspective of the shot stays what it was.
export const SHOTS = [
  { name: 'wide', w: 1600, h: 900, fov: 30, dist: 1.13, shift: [0.07, 0.05], aim: swing([0.12, -0.1, -0.09]), cam: swing([1.22, -0.03, 0.42]) },
  { name: 'phone', w: 720, h: 1280, fov: 40, dist: 1.1, shift: [0.05, 0.04], aim: swing([0.16, -0.3, -0.06]), cam: swing([1.6, 0.08, 0.65]) },
];

// Apply a shot's lens to a camera of the given pixel size.
export function frame(camera, shot, w, h, fovScale = 1) {
  camera.aspect = w / h;
  camera.fov = shot.fov * fovScale;
  camera.setViewOffset(w, h, -shot.shift[0] * w, -shot.shift[1] * h, w, h);
  camera.updateProjectionMatrix();
}

// The clip position for a moment of play: ping-pong over the kept part with
// a cosine, so the motion slows to rest at each end instead of bouncing.
export function clipTime(time, speed) {
  const span = LOOK.to - LOOK.from;
  const phase = (time * speed) / span;
  return LOOK.from + span * (0.5 - 0.5 * Math.cos(Math.PI * phase));
}

// The arms play slower than the rest (owner, 28.10.2026: the head's pace is
// right, the arms move far too fast). Two tracks of one clip, two clocks.
// Arms run at half the body's speed, so one PERIOD of play shows every pose
// the page will ever show — the crop walks exactly that.
export const SPEED = { body: 0.6, arms: 0.3 };
export const PERIOD = (2 * (LOOK.to - LOOK.from)) / SPEED.arms;
const ARM = /^[lr](Arm|Hand|Outer_Finger|Middle_Finger|Inner_Finger|Thumb)_/;

export function splitClip(clip) {
  const arms = clip.tracks.filter((t) => ARM.test(t.name));
  const body = clip.tracks.filter((t) => !ARM.test(t.name));
  return [new clip.constructor('body', clip.duration, body), new clip.constructor('arms', clip.duration, arms)];
}

// Set both actions for a moment of play; slow < 1 for reduced motion.
export function setClipTimes(actions, time, slow = 1) {
  actions[0].time = clipTime(time, SPEED.body * slow);
  actions[1].time = clipTime(time, SPEED.arms * slow);
}

// Pose = clip + the pointer's turn of the neck. Use this instead of
// mixer.update(): three's PropertyMixer writes a bone only when the clip value
// changed since the last frame, so on frames where the clip holds the neck
// still the previous turn stayed in the bone and the new one stacked on it —
// the head flicked up for a moment and snapped back (owner, 28.10.2026). The
// last turn is taken off before the clip is applied.
export function headTurner(bones, THREE) {
  const tmp = { q1: new THREE.Quaternion(), q2: new THREE.Quaternion(), q3: new THREE.Quaternion(), v1: new THREE.Vector3() };
  const UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(1, 0, 0);
  const base = new Map();
  // The jaw opens about its own X — measured from the clip, whose open and
  // closed frames differ by 15.8° about exactly that axis (public/jaw.html).
  const JAW = 'Lower_Jaw_010', X = new THREE.Vector3(1, 0, 0), jq = new THREE.Quaternion();
  const names = [...LOOK.chain.map(([n]) => n), JAW];
  return function pose(mixer, yaw, pitch, jaw = 0) {
    for (const name of names) if (base.has(name)) bones[name].quaternion.copy(base.get(name));
    mixer.update(0);
    for (const name of names) {
      if (!base.has(name)) base.set(name, new THREE.Quaternion());
      base.get(name).copy(bones[name].quaternion);
    }
    for (const [name, share] of LOOK.chain) {
      turnBone(bones[name], UP, yaw * share, THREE, tmp);
      turnBone(bones[name], SIDE, pitch * share, THREE, tmp);
    }
    if (jaw) bones[JAW].quaternion.multiply(jq.setFromAxisAngle(X, jaw));
  };
}

export function headTarget(bones, shot, THREE) {
  const h = bones.Head_09.getWorldPosition(new THREE.Vector3());
  return h.add(new THREE.Vector3(...shot.aim));
}

// Rotate a bone about a WORLD axis on top of whatever the clip set. Bone local
// axes in this rig point every which way; turning about world up keeps "left"
// meaning left for every link of the chain.
export function turnBone(bone, axisWorld, angle, THREE, tmp) {
  if (!angle) return;
  const pq = bone.parent.getWorldQuaternion(tmp.q1);
  const axis = tmp.v1.copy(axisWorld).applyQuaternion(tmp.q2.copy(pq).invert());
  bone.quaternion.premultiply(tmp.q3.setFromAxisAngle(axis, angle));
}
