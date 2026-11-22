import * as THREE from 'three';
import { GRAVITY } from '../constants';
import { replaceOnce } from '../render/shaderPatch';
import type { TerrainField } from './terrainField';

/** Feel values for glass shards. Tuned for readability on snow, not realism (tempered glass is ~1 cm crumbs). */
const SHARDS = {
  capacity: 2000,
  /** Seconds a shard lives; the last `fadeTime` of it is spent shrinking away. */
  lifetime: 10,
  fadeTime: 1.5,
  /** Scale of the unit triangle (≈1 m across), so shards are 6–16 cm. */
  sizeMin: 0.06,
  sizeMax: 0.16,
  /**
   * Crumbs: with each shard `crumbs` small ones, `crumbSize` (min..max) across, that scatter
   * wider and lose their speed sooner (× `crumbScatter`, × `crumbDrag`). They tumble fast and
   * catch the sun like glitter.
   */
  crumbs: 3,
  crumbSize: [0.015, 0.04] as const,
  crumbScatter: 1.5,
  crumbDrag: 1.8,
  /** Speed (m/s) thrown out from the pane, on top of the car's own velocity, plus random scatter. */
  eject: 3,
  scatter: 3,
  /**
   * Air drag (1/s): shards lose the car's speed quickly, so at speed they spray back past
   * the orbit camera instead of travelling along with the car.
   */
  drag: 1.4,
  /** Window glass: clear with a faint green-blue tint (coloured lenses pass their own). */
  tint: new THREE.Color('#cfeaee'),
  /**
   * The glass, drawn twice: its body tints whatever is behind it (`body` of the way to its tint, as
   * coloured glass filters light: it never adds a colour of its own), and over that its
   * reflections, added at full strength: the sky (`reflect` × as bright as the light all round,
   * so the chips read against the ground), most at grazing angles, and the sun's highlight,
   * flashing across its whole face as it turns to catch it (a flat face under a distant sun lights
   * up all at once). Smoother = shorter, brighter flashes. Not three's transmission, which sees only
   * solid things behind (a shard against a sandstorm's wall or the car's smoke showed clear sky).
   */
  roughness: 0.2,
  ior: 1.5,
  body: 1,
  reflect: 2,
};


interface Shard {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Quaternion;
  spinAxis: THREE.Vector3;
  spin: number;
  size: number;
  /** Air drag (1/s). */
  drag: number;
  age: number;
  tint: THREE.Color;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);

/**
 * Glass shards: visual-only particles (one instanced draw call) that fly,
 * tumble and bounce on the analytic terrain, then shrink away. No physics
 * bodies, so a shattered windshield costs next to nothing. Lit glass, so they
 * mirror the sky and flash in the sun as they turn.
 */
export class Shards {
  /** Its body (tinting what's behind) and its reflections, sharing their instances. */
  private readonly mesh: THREE.InstancedMesh;
  private readonly shine: THREE.InstancedMesh;
  private readonly shards: Shard[] = [];

  constructor(
    scene: THREE.Scene,
    private readonly field: TerrainField,
  ) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0.2, 0.3, 0, 0.9], 3));
    geometry.computeVertexNormals();
    const S = SHARDS;
    // The body: what's behind × (1 − body + body × tint), its colour premultiplied by its opacity
    // (no tone mapping or haze: it only filters what's behind, which has both already).
    const body = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      transparent: true,
      opacity: S.body,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    // The reflections alone, added on top.
    const shine = new THREE.MeshPhysicalMaterial({
      roughness: S.roughness,
      metalness: 0,
      ior: S.ior,
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    shine.onBeforeCompile = (shader) => {
      shader.fragmentShader = replaceOnce(shader.fragmentShader, '#include <opaque_fragment>', `gl_FragColor = vec4( reflectedLight.directSpecular + reflectedLight.indirectSpecular * ${S.reflect.toFixed(2)}, 1.0 );`, 'Glass shards');
    };
    this.mesh = new THREE.InstancedMesh(geometry, body, SHARDS.capacity);
    this.mesh.setColorAt(0, WHITE); // allocates instanceColor
    this.shine = new THREE.InstancedMesh(geometry, shine, SHARDS.capacity);
    // The same instances: written once, drawn twice.
    this.shine.instanceMatrix = this.mesh.instanceMatrix;
    for (const mesh of [this.mesh, this.shine]) {
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
  }

  /**
   * Bursts shards, and crumbs with them, from `points` (world space), carried along with
   * `velocity` and thrown out along `outward` (unit vector away from the car body). `tint`
   * defaults to window glass.
   */
  burst(points: readonly THREE.Vector3[], velocity: THREE.Vector3, outward: THREE.Vector3, tint = SHARDS.tint): void {
    const S = SHARDS;
    for (const p of points) {
      this.add(p, velocity, outward, THREE.MathUtils.lerp(S.sizeMin, S.sizeMax, Math.random()), 1, S.drag, tint);
      for (let i = 0; i < S.crumbs; i++) {
        this.add(p, velocity, outward, THREE.MathUtils.lerp(S.crumbSize[0], S.crumbSize[1], Math.random()), S.crumbScatter, S.drag * S.crumbDrag, tint);
      }
    }
  }

  /** One shard `size` across from `at`, its scatter × `scatter`. */
  private add(at: THREE.Vector3, velocity: THREE.Vector3, outward: THREE.Vector3, size: number, scatter: number, drag: number, tint: THREE.Color): void {
    const S = SHARDS;
    if (this.shards.length >= S.capacity) this.shards.shift();
    const spread = S.scatter * scatter;
    const v = velocity
      .clone()
      .addScaledVector(outward, S.eject * (0.5 + Math.random()))
      .add(new THREE.Vector3((Math.random() - 0.5) * spread, Math.random() * spread, (Math.random() - 0.5) * spread));
    this.shards.push({
      position: at.clone(),
      velocity: v,
      rotation: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6)),
      spinAxis: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
      spin: 6 + Math.random() * 14,
      size,
      drag,
      age: 0,
      tint,
    });
  }

  /**
   * Draws one invisible shard in the next render, so the glass's shader compiles while the game
   * starts instead of freezing the first crash that breaks a window. The next update hides it again.
   */
  warmUp(): void {
    this.mesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of [this.mesh, this.shine]) {
      mesh.count = 1;
      mesh.visible = true;
    }
  }

  update(dt: number): void {
    const S = SHARDS;
    let n = 0;
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      s.age += dt;
      if (s.age >= S.lifetime) continue;
      s.velocity.multiplyScalar(Math.exp(-s.drag * dt));
      s.velocity.y -= GRAVITY * dt;
      s.position.addScaledVector(s.velocity, dt);
      const ground = this.field.quickHeight(s.position.x, s.position.z) + 0.01;
      if (s.position.y < ground) {
        s.position.y = ground;
        s.velocity.set(s.velocity.x * 0.5, Math.abs(s.velocity.y) * 0.3, s.velocity.z * 0.5);
        s.spin *= 0.5;
      }
      s.rotation.multiply(_q.setFromAxisAngle(s.spinAxis, s.spin * dt));
      const fade = Math.min(1, (S.lifetime - s.age) / S.fadeTime);
      this.mesh.setMatrixAt(n, _m.compose(s.position, s.rotation, _s.setScalar(s.size * fade)));

      this.mesh.setColorAt(n, s.tint);
      this.shards[n++] = s;
    }
    this.shards.length = n;
    for (const mesh of [this.mesh, this.shine]) {
      mesh.count = n;
      mesh.visible = n > 0;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
