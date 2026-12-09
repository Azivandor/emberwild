import * as THREE from 'three';

/**
 * Monsters built in code: no model files. Each body plan ("golem", "beetle", "slime") makes a set of named parts
 * from simple shapes, and its animations are written as functions of time and turned into ordinary three.js clips,
 * so `Character` plays them exactly like the clips in a .glb file.
 *
 * A model in models.json uses one with { "proc": "<body plan>", "params": { colours, size... }, "profile": "creature" }.
 * The params make variants of one body plan (a bog slime and an ember slime are the same code).
 */

export type CreatureParams = Record<string, string | number | undefined>;
export interface Creature { model: THREE.Group; clips: THREE.AnimationClip[] }

const TAU = Math.PI * 2;
type V3 = [number, number, number];
/** Per part: rotation offset (radians, added to its rest rotation), position offset, scale factor. Functions of time t in seconds. */
type Motion = Record<string, { r?: (t: number) => V3; p?: (t: number) => V3; s?: (t: number) => V3 }>;

// ---------- shapes ----------

const col = (c: string | number | undefined, fallback: number) => new THREE.Color(c ?? fallback);

function mat(color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, flatShading: true, ...o });
}
function glowMat(color: THREE.ColorRepresentation, k = 1.2): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: k, roughness: 0.4, flatShading: true });
}
function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, m: THREE.Material, p: V3 = [0, 0, 0], s: V3 = [1, 1, 1], r: V3 = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, m);
  mesh.position.set(...p); mesh.scale.set(...s); mesh.rotation.set(...r);
  mesh.castShadow = true; mesh.receiveShadow = true;
  parent.add(mesh); return mesh;
}
/** A named pivot (joint) that animations move. */
function joint(parent: THREE.Object3D, name: string, p: V3 = [0, 0, 0], r: V3 = [0, 0, 0]): THREE.Group {
  const g = new THREE.Group(); g.name = name; g.position.set(...p); g.rotation.set(...r); parent.add(g); return g;
}
/** A rod from a to b (in parent space). */
function rod(parent: THREE.Object3D, a: V3, b: V3, r0: number, r1: number, m: THREE.Material, sides = 6): THREE.Mesh {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), len = va.distanceTo(vb);
  const mesh = add(parent, new THREE.CylinderGeometry(r1, r0, len, sides), m);
  mesh.position.copy(va).lerp(vb, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.sub(va).normalize());
  return mesh;
}
/** A lumpy rock: an icosahedron with its corners pushed in and out. */
function rock(r: number, seed: number, detail = 0): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3();
  const moved = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`; // shared corners move together
    let k = moved.get(key);
    if (k === undefined) { k = 0.82 + 0.3 * frac(Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453); moved.set(key, k); }
    v.multiplyScalar(k); p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
const frac = (x: number) => x - Math.floor(x);

// ---------- animation ----------

const ease = (x: number) => x * x * (3 - 2 * x);
/** Piecewise curve through [time, value] points with smooth easing between them. */
function keys(pts: [number, number][]): (t: number) => number {
  return t => {
    if (t <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      const [t1, v1] = pts[i], [t0, v0] = pts[i - 1];
      if (t <= t1) return v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
    }
    return pts[pts.length - 1][1];
  };
}

function makeClip(model: THREE.Object3D, name: string, dur: number, motion: Motion): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const n = Math.max(2, Math.round(dur * 20)), times = Array.from({ length: n + 1 }, (_, i) => (i / n) * dur);
  const e = new THREE.Euler(), q = new THREE.Quaternion();
  for (const [part, m] of Object.entries(motion)) {
    const o = model.getObjectByName(part);
    if (!o) throw new Error(`creature clip ${name}: no part ${part}`);
    if (m.r) {
      const v: number[] = [];
      for (const t of times) { const [x, y, z] = m.r(t); e.set(o.rotation.x + x, o.rotation.y + y, o.rotation.z + z); q.setFromEuler(e); v.push(q.x, q.y, q.z, q.w); }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${part}.quaternion`, times, v));
    }
    if (m.p) {
      const v: number[] = [];
      for (const t of times) { const [x, y, z] = m.p(t); v.push(o.position.x + x, o.position.y + y, o.position.z + z); }
      tracks.push(new THREE.VectorKeyframeTrack(`${part}.position`, times, v));
    }
    if (m.s) {
      const v: number[] = [];
      for (const t of times) { const [x, y, z] = m.s(t); v.push(o.scale.x * x, o.scale.y * y, o.scale.z * z); }
      tracks.push(new THREE.VectorKeyframeTrack(`${part}.scale`, times, v));
    }
  }
  return new THREE.AnimationClip(name, dur, tracks);
}

// ---------- body plans ----------

/** A hulking stone golem with glowing crystals growing from its back. About 3 m tall. */
function golem(P: CreatureParams): Creature {
  const model = new THREE.Group();
  const stone = mat(col(P.body, 0x7d8088)), dark = mat(col(P.body, 0x7d8088).multiplyScalar(0.7));
  const moss = mat(col(P.moss, 0x5f7f3a)), crystal = glowMat(col(P.crystal, 0x59d6ff), 0.9), eye = glowMat(col(P.eyes ?? P.crystal, 0x9ff0ff), 2.2);
  const rig = joint(model, 'rig');
  // legs
  for (const s of [1, -1]) {
    const leg = joint(rig, s > 0 ? 'legL' : 'legR', [0.45 * s, 1.15, 0]);
    add(leg, rock(0.36, 3 + s), dark, [0, -0.35, 0], [1, 1.25, 1]);
    add(leg, rock(0.4, 5 + s), stone, [0, -0.92, 0.08], [1.1, 0.6, 1.35]);
  }
  // torso, head, crystals
  const torso = joint(rig, 'torso', [0, 1.15, 0]);
  add(torso, rock(0.85, 1, 1), stone, [0, 0.8, -0.05], [1.1, 0.85, 0.85]);   // chest
  add(torso, rock(0.42, 2), dark, [0, 0.12, 0], [1.25, 0.8, 1]);            // waist
  add(torso, new THREE.SphereGeometry(0.38, 6, 4), moss, [0.55, 1.42, -0.15], [1, 0.3, 0.9]);
  add(torso, new THREE.SphereGeometry(0.32, 6, 4), moss, [-0.35, 1.38, -0.4], [1.2, 0.3, 1]);
  // a glowing crystal heart set in the chest, with a few chips of crystal breaking through the stone around it
  add(torso, new THREE.OctahedronGeometry(0.3), eye, [0, 0.92, 0.62], [1, 1.3, 0.75]);
  add(torso, rock(0.22, 31), dark, [0, 0.55, 0.6], [1.6, 0.6, 0.7]);  // stone ledge under the heart
  for (const [p, r, h] of [[[0.42, 1.1, 0.5], [0.6, 0, -0.9], 0.26], [[-0.45, 0.75, 0.52], [0.5, 0, 1.0], 0.22], [[0.38, 0.55, 0.55], [0.9, 0, -0.5], 0.2], [[-0.3, 1.2, 0.5], [0.4, 0, 0.7], 0.18]] as [V3, V3, number][]) {
    add(torso, new THREE.ConeGeometry(h * 0.3, h, 5), crystal, p, [1, 1, 1], r);
  }
  const light = mat(col(P.body, 0x7d8088).multiplyScalar(1.18));
  add(torso, rock(0.3, 21), light, [0.35, 1.35, 0.35], [1.3, 0.5, 0.9]);   // lighter slabs across the chest
  add(torso, rock(0.28, 23), light, [-0.4, 1.3, 0.38], [1.2, 0.5, 0.9]);
  const head = joint(torso, 'head', [0, 1.38, 0.5]);
  add(head, new THREE.SphereGeometry(0.22, 6, 4), moss, [-0.08, 0.38, -0.05], [1.3, 0.3, 1.1]);
  add(head, rock(0.4, 9), stone, [0, 0.12, 0], [1.1, 0.85, 1]);
  add(head, new THREE.BoxGeometry(0.62, 0.14, 0.22), dark, [0, 0.26, 0.26], [1, 1, 1], [0.25, 0, 0]); // brow
  for (const s of [1, -1]) add(head, new THREE.OctahedronGeometry(0.09), eye, [0.15 * s, 0.13, 0.34]);
  const crystals: [V3, number, V3][] = [
    [[0, 1.65, -0.45], 0.95, [-0.35, 0, 0]], [[0.45, 1.5, -0.5], 0.7, [-0.45, 0, -0.45]], [[-0.45, 1.45, -0.5], 0.75, [-0.45, 0, 0.5]],
    [[0.15, 1.15, -0.8], 0.55, [-1.0, 0, -0.1]], [[-0.25, 0.9, -0.75], 0.45, [-1.2, 0, 0.3]],
  ];
  for (const [p, h, r] of crystals) add(torso, new THREE.ConeGeometry(h * 0.28, h, 5), crystal, p, [1, 1, 1], r);
  // arms: shoulder, elbow, a big stone fist
  for (const s of [1, -1]) {
    const arm = joint(torso, s > 0 ? 'armL' : 'armR', [1.22 * s, 1.2, 0], [0, 0, 0.18 * s]);
    add(arm, rock(0.4, 11 + s), stone, [0, 0.02, 0], [1.05, 0.9, 1]);
    add(arm, new THREE.ConeGeometry(0.13, 0.6, 5), crystal, [0.1 * s, 0.42, -0.05], [1, 1, 1], [-0.2, 0, -0.35 * s]);
    add(arm, rock(0.24, 13 + s), dark, [0, -0.5, 0], [1, 1.6, 1]);
    const fore = joint(arm, s > 0 ? 'foreL' : 'foreR', [0, -0.88, 0], [-0.15, 0, -0.1 * s]);
    add(fore, rock(0.3, 15 + s), stone, [0, -0.3, 0], [1, 1.4, 1]);
    add(fore, rock(0.5, 17 + s, 1), stone, [0, -0.82, 0.06], [1.05, 0.95, 1.1]);
    add(fore, new THREE.SphereGeometry(0.22, 6, 4), moss, [0.05 * s, -0.12, -0.12], [1.1, 0.35, 1.2], [0.3, 0, 0]);
    add(fore, new THREE.ConeGeometry(0.09, 0.32, 5), crystal, [0.25 * s, -0.75, -0.25], [1, 1, 1], [-0.6, 0, -1.1 * s]);
  }

  const swing = (T: number, a: number) => (t: number) => Math.sin((t / T) * TAU) * a;
  const walk = (T: number, a: number): Motion => ({
    legL: { r: t => [-swing(T, a)(t), 0, 0] }, legR: { r: t => [swing(T, a)(t), 0, 0] },
    armL: { r: t => [swing(T, a * 0.7)(t), 0, 0] }, armR: { r: t => [-swing(T, a * 0.7)(t), 0, 0] },
    rig: { p: t => [0, -Math.abs(Math.sin((t / T) * TAU)) * 0.08 * (a / 0.4), 0] },
    torso: { r: t => [0.12 * (a / 0.4), Math.sin((t / T) * TAU) * 0.1, Math.sin((t / T) * TAU) * 0.06] },
  });
  const punch = (side: 'L' | 'R', d: number): Motion => {
    const arm = keys([[0, 0], [d * 0.45, -2.5], [d * 0.62, -1.2], [d, 0]]), lean = keys([[0, 0], [d * 0.45, -0.12], [d * 0.62, 0.3], [d, 0]]);
    const sgn = side === 'R' ? 1 : -1;
    return {
      ['arm' + side]: { r: t => [arm(t), 0, 0] },
      ['fore' + side]: { r: t => [keys([[0, 0], [d * 0.45, -0.9], [d * 0.62, 0], [d, 0]])(t), 0, 0] },
      torso: { r: t => [lean(t), lean(t) * 0.6 * sgn, 0] },
    };
  };
  const clips = [
    makeClip(model, 'idle', 2.4, {
      torso: { r: t => [Math.sin((t / 2.4) * TAU) * 0.03, 0, 0], p: t => [0, Math.sin((t / 2.4) * TAU) * 0.03, 0] },
      head: { r: t => [0, Math.sin((t / 2.4) * TAU) * 0.15, 0] },
      armL: { r: t => [0, 0, Math.sin((t / 2.4) * TAU) * 0.05] }, armR: { r: t => [0, 0, -Math.sin((t / 2.4) * TAU) * 0.05] },
    }),
    makeClip(model, 'walk', 1.3, walk(1.3, 0.4)),
    makeClip(model, 'run', 0.85, walk(0.85, 0.65)),
    makeClip(model, 'attack', 1.0, punch('R', 1.0)),
    makeClip(model, 'attack2', 1.0, punch('L', 1.0)),
    makeClip(model, 'slam', 1.3, {
      armL: { r: t => [keys([[0, 0], [0.55, -2.9], [0.78, -0.9], [1.3, 0]])(t), 0, 0] },
      armR: { r: t => [keys([[0, 0], [0.55, -2.9], [0.78, -0.9], [1.3, 0]])(t), 0, 0] },
      torso: { r: t => [keys([[0, 0], [0.55, -0.2], [0.78, 0.45], [1.3, 0]])(t), 0, 0] },
      rig: { p: t => [0, keys([[0, 0], [0.55, 0.1], [0.78, -0.25], [1.3, 0]])(t), 0] },
    }),
    makeClip(model, 'hit', 0.5, {
      torso: { r: t => [keys([[0, 0], [0.12, -0.25], [0.5, 0]])(t), 0, 0] },
      head: { r: t => [keys([[0, 0], [0.12, -0.3], [0.5, 0]])(t), 0, 0] },
    }),
    makeClip(model, 'death', 2.2, {
      rig: { r: t => [keys([[0, 0], [0.3, -0.12], [1.1, 1.5], [1.3, 1.38], [1.5, 1.45]])(t), 0, 0], p: t => [0, keys([[0, 0], [1.1, 0.35]])(t), 0] },
      armL: { r: t => [keys([[0, 0], [1.1, -1.4]])(t), 0, 0.4] }, armR: { r: t => [keys([[0, 0], [1.1, -1.2]])(t), 0, -0.3] },
      head: { r: t => [keys([[0, 0], [1.2, 0.4]])(t), 0, 0] },
    }),
  ];
  return { model, clips };
}

/** A giant horned beetle with a glossy shell, six legs and snapping mandibles. About 1.4 m tall, 2.4 m long. */
function beetle(P: CreatureParams): Creature {
  const model = new THREE.Group();
  const shell = new THREE.MeshStandardMaterial({ color: col(P.shell, 0x2f6b4a), roughness: 0.3, metalness: 0.45, flatShading: true });
  const under = mat(col(P.body, 0x2b2420)), horn = mat(col(P.horn, 0xd9c89a), { roughness: 0.5 }), eye = glowMat(col(P.eyes, 0xffb03a), 1.6);
  const leg = mat(col(P.legs, 0x4a3a2c));
  const rig = joint(model, 'rig');
  const body = joint(rig, 'body', [0, 0.78, 0]);
  const top = joint(body, 'shell'); // everything but the legs, so it can rock while the feet stay put
  add(top, new THREE.SphereGeometry(0.72, 10, 7), under, [0, -0.05, -0.35], [0.95, 0.65, 1.25]);
  for (const s of [1, -1]) { // the two wing cases, split down the middle
    add(top, new THREE.SphereGeometry(0.74, 10, 7, s > 0 ? 0 : Math.PI, Math.PI, 0, Math.PI * 0.62), shell, [0.03 * s, 0.02, -0.38], [0.98, 0.75, 1.3], [0, -Math.PI / 2, 0]);
  }
  add(top, new THREE.SphereGeometry(0.5, 9, 6), shell, [0, 0.08, 0.52], [1, 0.75, 0.75]); // thorax
  const head = joint(top, 'head', [0, 0.02, 0.9]);
  add(head, new THREE.SphereGeometry(0.33, 8, 6), under, [0, 0, 0.1], [1.05, 0.8, 1]);
  rod(head, [0, 0.12, 0.25], [0, 0.55, 0.62], 0.13, 0.08, horn);   // the great horn, curving up
  rod(head, [0, 0.55, 0.62], [0, 0.95, 0.6], 0.08, 0.015, horn);
  rod(top, [0, 0.5, 0.45], [0, 0.75, 0.95], 0.09, 0.015, horn);   // second horn from the thorax
  for (const s of [1, -1]) {
    add(head, new THREE.SphereGeometry(0.07, 6, 4), eye, [0.22 * s, 0.1, 0.3]);
    const mand = joint(head, s > 0 ? 'mandL' : 'mandR', [0.16 * s, -0.1, 0.36]);
    rod(mand, [0, 0, 0], [0.08 * s, 0, 0.22], 0.06, 0.045, horn);
    rod(mand, [0.08 * s, 0, 0.22], [-0.04 * s, 0, 0.38], 0.045, 0.01, horn);
    rod(head, [0.12 * s, 0.15, 0.3], [0.35 * s, 0.45, 0.6], 0.015, 0.01, under);
  }
  // six legs, three each side: hip joint (swing), knee joint (lift)
  const legNames: string[] = [];
  [0.55, 0.15, -0.3].forEach((z, i) => {
    for (const s of [1, -1]) {
      const name = `leg${s > 0 ? 'L' : 'R'}${i}`; legNames.push(name);
      const hip = joint(body, name, [0.38 * s, -0.12, z], [0, (i - 1) * -0.6 * s, 0]);
      rod(hip, [0, 0, 0], [0.55 * s, 0.4, 0], 0.11, 0.09, leg);            // thigh, up to a raised knee
      add(hip, new THREE.SphereGeometry(0.105, 6, 4), leg, [0.55 * s, 0.4, 0]);
      const knee = joint(hip, name + 'k', [0.55 * s, 0.4, 0]);
      rod(knee, [0, 0, 0], [0.55 * s, -0.86, 0], 0.09, 0.05, leg);           // shin, out and down
      add(knee, new THREE.SphereGeometry(0.06, 5, 4), leg, [0.55 * s, -0.86, 0]);
      rod(knee, [0.55 * s, -0.86, 0], [0.78 * s, -1.0, 0], 0.05, 0.02, leg); // foot, resting on the ground
      add(knee, new THREE.ConeGeometry(0.035, 0.14, 4), horn, [0.45 * s, -0.55, 0], [1, 1, 1], [0, 0, 0.9 * s]); // spur
    }
  });

  const gait = (T: number, a: number): Motion => {
    const m: Motion = {};
    for (const name of legNames) {
      const s = name[3] === 'L' ? 1 : -1, i = Number(name[4]);
      const ph = ((i + (s > 0 ? 0 : 1)) % 2) * Math.PI; // tripod gait: L0, R1, L2 step together
      m[name] = { r: t => { const u = (t / T) * TAU + ph; return [0, -s * a * Math.sin(u), s * 0.3 * Math.max(0, Math.cos(u))]; } };
    }
    m.body = { r: t => [0, Math.sin((t / T) * TAU) * 0.05, Math.sin((t / T) * TAU * 2) * 0.03], p: t => [0, Math.abs(Math.sin((t / T) * TAU)) * 0.04, 0] };
    return m;
  };
  /** Body lunges forward by d(t) metres while the feet stay put: each leg turns back to match. */
  const lunge = (d: (t: number) => number): Motion => {
    const m: Motion = { body: { p: t => [0, 0, d(t)] } };
    for (const name of legNames) { const s = name[3] === 'L' ? 1 : -1, reach = 1 - Number(name[4]) * 0.1; m[name] = { r: t => [0, s * d(t) / reach, 0] }; }
    return m;
  };
  const mand = (close: (t: number) => number): Motion => ({ mandL: { r: t => [0, -close(t), 0] }, mandR: { r: t => [0, close(t), 0] } });
  const clips = [
    makeClip(model, 'idle', 2, {
      body: { p: t => [0, Math.sin((t / 2) * TAU) * 0.02, 0] },
      head: { r: t => [0, Math.sin((t / 2) * TAU) * 0.15, 0] },
      ...mand(t => Math.max(0, Math.sin((t / 2) * TAU * 2)) * 0.3),
    }),
    makeClip(model, 'walk', 0.7, gait(0.7, 0.32)),
    makeClip(model, 'run', 0.42, gait(0.42, 0.42)),
    makeClip(model, 'attack', 0.9, { // horn toss
      ...lunge(keys([[0, 0], [0.35, -0.15], [0.55, 0.3], [0.9, 0]])),
      shell: { r: t => [keys([[0, 0], [0.35, 0.12], [0.55, -0.12], [0.9, 0]])(t), 0, 0] },
      head: { r: t => [keys([[0, 0], [0.35, 0.45], [0.55, -0.6], [0.9, 0]])(t), 0, 0] },
    }),
    makeClip(model, 'attack2', 0.8, { // bite
      ...lunge(keys([[0, 0], [0.3, 0.3], [0.8, 0]])),
      ...mand(keys([[0, -0.4], [0.25, -0.5], [0.35, 0.45], [0.8, 0]])),
    }),
    makeClip(model, 'hit', 0.45, { ...lunge(keys([[0, 0], [0.1, -0.15], [0.45, 0]])), shell: { r: t => [keys([[0, 0], [0.1, -0.15], [0.45, 0]])(t), 0, 0] } }),
    makeClip(model, 'death', 1.8, {
      rig: { r: t => [0, 0, keys([[0, 0], [0.25, -0.2], [0.9, Math.PI]])(t)], p: t => [0, keys([[0, 0], [0.45, 1.2], [0.9, 1.5]])(t), 0] },
      ...Object.fromEntries(legNames.map(n => [n + 'k', { r: (t: number) => [0, 0, keys([[0, 0], [1.2, (n[3] === 'L' ? 1 : -1) * -0.9]])(t)] as V3 }])),
    }),
  ];
  return { model, clips };
}

/** A wobbling, see-through slime with eyes floating inside. About 1.1 m tall. */
function slime(P: CreatureParams): Creature {
  const model = new THREE.Group();
  const c = col(P.color, 0x6fbf3a);
  const goo = new THREE.MeshStandardMaterial({ color: c, roughness: 0.15, metalness: 0, transparent: true, opacity: 0.72, emissive: c, emissiveIntensity: 0.18 });
  const core = new THREE.MeshStandardMaterial({ color: c.clone().multiplyScalar(0.45), roughness: 0.5 });
  const white = new THREE.MeshStandardMaterial({ color: 0xf6f6ee, roughness: 0.3 }), black = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3 });
  const shine = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 });
  const rig = joint(model, 'rig');
  const blob = joint(rig, 'blob');
  const skin = add(blob, new THREE.SphereGeometry(0.62, 18, 12), goo, [0, 0.54, 0], [1, 0.88, 1]);
  skin.castShadow = true;
  add(blob, new THREE.IcosahedronGeometry(0.28, 0), core, [0, 0.42, -0.08]);
  for (let i = 0; i < 4; i++) add(blob, new THREE.SphereGeometry(0.05 + i * 0.012, 6, 4), core, [Math.sin(i * 2.1) * 0.3, 0.3 + i * 0.12, Math.cos(i * 2.1) * 0.25]);
  add(blob, new THREE.SphereGeometry(0.12, 8, 6), shine, [-0.22, 0.88, 0.3], [1, 0.55, 0.7], [0.4, 0, 0.5]);
  const eyes = joint(blob, 'eyes', [0, 0.66, 0.46]);
  for (const s of [1, -1]) {
    add(eyes, new THREE.SphereGeometry(0.15, 10, 8), white, [0.18 * s, 0, 0]);
    add(eyes, new THREE.SphereGeometry(0.075, 8, 6), black, [0.18 * s, 0.01, 0.11]);
  }
  const hop = (T: number, h: number): Motion => {
    const u = (t: number) => (t / T) % 1;
    const y = (t: number) => { const x = u(t); return x > 0.2 && x < 0.8 ? Math.sin(((x - 0.2) / 0.6) * Math.PI) * h : 0; };
    const sq = (t: number) => { const x = u(t); return x < 0.2 ? Math.sin((x / 0.2) * Math.PI) : x > 0.8 ? Math.sin(((x - 0.8) / 0.2) * Math.PI) : -0.6 * Math.sin(((x - 0.2) / 0.6) * Math.PI); };
    return {
      rig: { p: t => [0, y(t), 0] },
      blob: { s: t => { const k = sq(t) * 0.22; return [1 + k * 0.7, 1 - k, 1 + k * 0.7]; } },
      eyes: { p: t => [0, -sq(t) * 0.05, 0] },
    };
  };
  const clips = [
    makeClip(model, 'idle', 1.6, {
      blob: { s: t => { const k = Math.sin((t / 1.6) * TAU) * 0.05; return [1 + k, 1 - k, 1 + k]; } },
      eyes: { r: t => [0, Math.sin((t / 1.6) * TAU * 0.5) * 0.4, 0] },
    }),
    makeClip(model, 'walk', 0.8, hop(0.8, 0.35)),
    makeClip(model, 'run', 0.55, hop(0.55, 0.45)),
    makeClip(model, 'attack', 0.9, { // gather, then lunge
      blob: { s: t => { const k = keys([[0, 0], [0.35, 0.3], [0.5, -0.35], [0.9, 0]])(t); return [1 + k * 0.6, 1 - k, 1 + Math.max(0, -k) * 1.2]; } },
      rig: { p: t => [0, keys([[0, 0], [0.5, 0.25], [0.65, 0], [0.9, 0]])(t), keys([[0, 0], [0.35, -0.1], [0.55, 0.7], [0.9, 0]])(t)] },
    }),
    makeClip(model, 'hit', 0.5, { blob: { s: t => { const k = Math.sin(t * 30) * 0.18 * (1 - t / 0.5); return [1 + k, 1 - k, 1 + k]; } } }),
    makeClip(model, 'death', 1.5, {
      blob: { s: t => { const k = keys([[0, 0], [0.2, -0.15], [1.2, 1]])(t); return [1 + k * 0.8, 1 - k * 0.9, 1 + k * 0.8]; } },
      eyes: { p: t => [0, keys([[0, 0], [1.2, -0.3]])(t), 0] },
    }),
  ];
  return { model, clips };
}

const PLANS: Record<string, (p: CreatureParams) => Creature> = { golem, beetle, slime };
export const creaturePlans = Object.keys(PLANS);

export function buildCreature(plan: string, params: CreatureParams = {}): Creature {
  const f = PLANS[plan];
  if (!f) throw new Error(`Unknown creature body plan "${plan}"`);
  return f(params);
}
