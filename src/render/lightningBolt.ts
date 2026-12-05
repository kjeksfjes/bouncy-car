import * as THREE from 'three';

/**
 * A lightning bolt (see StormWall, StormLightning), made up anew for each flash: a channel from the
 * storm cloud to the ground that wanders off sideways first and then down, jagged at every scale
 * (each stretch split at its middle, the middle pushed aside by up to `rough` of its length, the
 * halves split again, `depth` times), forking now and then (`forks`, min..max: branches off the
 * upper part, each dropping `reach` of the way to the ground, min..max; `toGround` of them a second
 * channel all the way down). Drawn as a hairline core `core` px wide in a soft glow `glow` px
 * wide, the same on screen however far off (a real channel is far thinner than a pixel; its glow
 * is what shows), white tinged pink-violet (`coreColour`, `glowColour`); the branches `branch`
 * as bright (min..max). It comes out of the dust it starts in: over its top `emerge` of the way
 * down it goes from `veiled` as bright, its glow the dust's colour (`dustColour`), to its own.
 * Seen through haze (see setHaze) it fades with distance, its glow first taking the dust's colour.
 * Feel values, after photographs.
 */
const BOLT = {
  rough: 0.28,
  depth: 6,
  forks: [1, 3] as const,
  reach: [0.12, 0.4] as const,
  toGround: 0.2,
  branch: [0.3, 0.6] as const,
  core: 1.6,
  glow: 9,
  coreColour: new THREE.Color('#fff3fb').multiplyScalar(2.2),
  glowColour: new THREE.Color('#d9a6ff').multiplyScalar(0.55),
  dustColour: new THREE.Color('#ffb070').multiplyScalar(0.5),
  veiled: 0.15,
  emerge: 0.25,
};

/** A random number in [lo, hi). */
function between([lo, hi]: readonly [number, number]): number {
  return lo + Math.random() * (hi - lo);
}

/** A point on the bolt's plane: across (m) and up (m). */
type P2 = [number, number];

/** Pushes the jagged path from `a` to `b` into `out` (without `a`, with `b`): see BOLT.rough. */
function jagged(a: P2, b: P2, depth: number, out: P2[]): void {
  if (depth === 0) {
    out.push(b);
    return;
  }
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const push = (Math.random() * 2 - 1) * BOLT.rough;
  // Aside, across the stretch (its normal, times its length).
  const mid: P2 = [(a[0] + b[0]) / 2 - dy * push, (a[1] + b[1]) / 2 + dx * push];
  jagged(a, mid, depth - 1, out);
  jagged(mid, b, depth - 1, out);
}

/** A path through `keys`, jagged between each. */
function channel(keys: P2[], depth: number): P2[] {
  const out: P2[] = [keys[0]];
  for (let i = 1; i < keys.length; i++) jagged(keys[i - 1], keys[i], depth, out);
  return out;
}

const VERTEX = /* glsl */ `
  attribute vec3 other;
  attribute float side;
  attribute float order;
  attribute float bright;
  attribute float fork;
  uniform vec2 resolution;
  uniform float width;
  uniform float pixelRatio;
  varying float vAcross;
  varying float vBright;
  varying float vFork;
  varying float vHeight;
  varying float vFar;
  void main() {
    vFar = distance( position, cameraPosition );
    vec4 a = projectionMatrix * viewMatrix * vec4( position, 1.0 );
    vec4 b = projectionMatrix * viewMatrix * vec4( other, 1.0 );
    // Across the stretch on screen, so it's as wide in pixels anywhere.
    vec2 along = normalize( ( b.xy / b.w - a.xy / a.w ) * resolution ) * order;
    vec2 normal = vec2( -along.y, along.x );
    a.xy += normal * side * width * pixelRatio / resolution * a.w;
    gl_Position = a;
    vAcross = side;
    vBright = bright;
    vFork = fork;
    vHeight = position.y;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float light;
  uniform float forkLight;
  uniform float corePart;
  uniform vec2 emerge;
  uniform vec3 coreColour;
  uniform vec3 glowColour;
  uniform vec3 dustColour;
  uniform float seeFar;
  varying float vFar;
  varying float vAcross;
  varying float vBright;
  varying float vFork;
  varying float vHeight;
  void main() {
    float d = abs( vAcross );
    float aa = fwidth( d );
    float core = 1.0 - smoothstep( corePart - aa, corePart + aa, d );
    float glow = exp( -4.0 * d ) * ( 1.0 - d );
    // Coming out of the dust it starts in (emerge: from its top down to where it's clear of it).
    float clear = smoothstep( emerge.x, emerge.y, vHeight );
    vec3 haze = mix( dustColour, glowColour, clear );
    float lit = mix( light, forkLight, vFork ) * vBright * mix( ${BOLT.veiled.toFixed(3)}, 1.0, clear );
    // Through haze, fading with distance (by seeFar m to a third), taking the dust's colour.
    float seen = exp( -vFar / seeFar );
    haze = mix( dustColour, haze, seen );
    vec3 coreLit = mix( dustColour * 3.0, coreColour, seen );
    lit *= seen;
    // The core is lost in the dust before its glow is.
    gl_FragColor = vec4( ( coreLit * core * mix( 0.6, 1.0, clear ) + haze * glow ) * lit, 1.0 );
  }
`;

/** One bolt at a time (see BOLT): made anew by build, lit by setLight. */
export class LightningBolt {
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly size = new THREE.Vector2();

  constructor(scene: THREE.Scene) {
    const B = BOLT;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        resolution: { value: new THREE.Vector2(1, 1) },
        pixelRatio: { value: 1 },
        width: { value: B.glow / 2 },
        corePart: { value: B.core / B.glow },
        light: { value: 0 },
        forkLight: { value: 0 },
        emerge: { value: new THREE.Vector2() },
        coreColour: { value: B.coreColour },
        glowColour: { value: B.glowColour },
        dustColour: { value: B.dustColour },
        seeFar: { value: 1e9 },
      },
      transparent: true,
      // Its quads wind either way on screen, as the channel turns.
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    // After the storm's wall (0.5), whose dust it shows through (it's veiled in its own shader).
    this.mesh.renderOrder = 0.6;
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getDrawingBufferSize(this.size);
      material.uniforms.resolution.value.copy(this.size);
      // Widths are in CSS pixels, the same on any screen.
      material.uniforms.pixelRatio.value = renderer.getPixelRatio();
    };
    scene.add(this.mesh);
  }

  /**
   * Makes a new bolt on a vertical plane: from `top` (m up, in the dust it comes out of) down to
   * `ground` (m up), starting `start` m across; `place` turns a point on the plane (across, up)
   * into the world. Options: it runs off sideways by `wander` of its height (min..max) on the way
   * down; `start` is where its top is, or with `toGround` where it meets the ground; `depth` how
   * many times its stretches are split (more for a bolt seen close, see BOLT.depth); `secondGround`
   * how many of its forks reach the ground as a second channel (see BOLT.toGround). Gives back
   * where on the plane (across, up) it's deep in the dust (the dust round it there lights up with
   * it), where it meets the ground, and its main channel, top to ground.
   */
  build(
    start: number,
    top: number,
    ground: number,
    place: (across: number, up: number, out: THREE.Vector3) => THREE.Vector3,
    {
      wander = [0.3, 0.8],
      toGround = false,
      depth = BOLT.depth,
      secondGround = BOLT.toGround,
    }: { wander?: readonly [number, number]; toGround?: boolean; depth?: number; secondGround?: number } = {},
  ): { deep: [number, number]; end: [number, number]; main: readonly P2[] } {
    const B = BOLT;
    const h = top - ground;
    // Off sideways first (a long run under the cloud), then down, ending further along.
    const run = (Math.random() < 0.5 ? -1 : 1) * h * between(wander);
    const keys: P2[] = [
      [0, top],
      [run * 0.6, top - h * (0.1 + 0.15 * Math.random())],
      [run * (0.8 + 0.4 * Math.random()), top - h * (0.45 + 0.15 * Math.random())],
      [run * (0.9 + 0.5 * Math.random()), ground],
    ];
    const shift = toGround ? start - keys[keys.length - 1][0] : start;
    for (const k of keys) k[0] += shift;
    const main = channel(keys, depth);
    const paths: { points: P2[]; bright: number; fork: number }[] = [{ points: main, bright: 1, fork: 0 }];
    const forks = Math.floor(between([B.forks[0], B.forks[1] + 1]));
    for (let i = 0; i < forks; i++) {
      const from = main[Math.floor(main.length * (0.15 + 0.55 * Math.random()))];
      const down = from[1] - ground;
      const all = Math.random() < secondGround;
      const drop = all ? down : down * between(B.reach);
      const aside = (Math.random() * 2 - 1) * drop * 0.6;
      const end: P2 = [from[0] + aside, from[1] - drop];
      const mid: P2 = [from[0] + aside * (0.3 + 0.4 * Math.random()), from[1] - drop * (0.3 + 0.3 * Math.random())];
      paths.push({ points: channel([from, mid, end], depth - 1), bright: all ? 0.8 : between(B.branch), fork: all ? 0 : 1 });
    }
    // Four corners a stretch: each end, either side.
    let stretches = 0;
    for (const p of paths) stretches += p.points.length - 1;
    const position = new Float32Array(stretches * 12);
    const other = new Float32Array(stretches * 12);
    const side = new Float32Array(stretches * 4);
    const order = new Float32Array(stretches * 4);
    const bright = new Float32Array(stretches * 4);
    const fork = new Float32Array(stretches * 4);
    const index: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let k = 0;
    for (const p of paths) {
      for (let i = 1; i < p.points.length; i++) {
        place(p.points[i - 1][0], p.points[i - 1][1], a);
        place(p.points[i][0], p.points[i][1], b);
        for (let c = 0; c < 4; c++) {
          const v = k * 4 + c;
          const atStart = c < 2;
          (atStart ? a : b).toArray(position, v * 3);
          (atStart ? b : a).toArray(other, v * 3);
          side[v] = c % 2 === 0 ? -1 : 1;
          order[v] = atStart ? 1 : -1;
          bright[v] = p.bright;
          fork[v] = p.fork;
        }
        const v = k * 4;
        index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
        k++;
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('other', new THREE.BufferAttribute(other, 3));
    geometry.setAttribute('side', new THREE.BufferAttribute(side, 1));
    geometry.setAttribute('order', new THREE.BufferAttribute(order, 1));
    geometry.setAttribute('bright', new THREE.BufferAttribute(bright, 1));
    geometry.setAttribute('fork', new THREE.BufferAttribute(fork, 1));
    geometry.setIndex(index);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    const at = new THREE.Vector3();
    this.mesh.material.uniforms.emerge.value.set(place(start, top, at).y, place(start, top - h * B.emerge, at).y);
    // Partway down the stretch it comes out of the dust over.
    const deep = main.find((p) => p[1] < top - h * B.emerge * 0.5) ?? main[0];
    const end = main[main.length - 1];
    return { deep: [deep[0], deep[1]], end: [end[0], end[1]], main };
  }

  /** How wide it's drawn (px): its core and its glow (see BOLT.core, BOLT.glow). */
  setWidth(core: number, glow: number): void {
    const u = this.mesh.material.uniforms;
    u.width.value = glow / 2;
    u.corePart.value = core / glow;
  }

  /** Seen through haze: fading with distance, to a third by `seeFar` m (Infinity: clear air). */
  setHaze(seeFar: number): void {
    this.mesh.material.uniforms.seeFar.value = Math.min(seeFar, 1e9);
  }

  /** How brightly it's lit now: the channel to the ground, and the forks (lit by the first stroke only). */
  setLight(main: number, forks: number): void {
    const u = this.mesh.material.uniforms;
    u.light.value = main;
    u.forkLight.value = forks;
    this.mesh.visible = main > 0.002 || forks > 0.002;
  }
}
