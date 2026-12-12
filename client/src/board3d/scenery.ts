/**
 * Everything around the board that is there for atmosphere: the sky, the
 * rings turning under the board, light racing round the track, the energy
 * core at the centre and the dust in the air. None of it carries game state.
 */

import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Points,
  RepeatWrapping,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  TorusGeometry,
} from 'three';
import type { BoardGeometry } from '../board/geometry';
import { paletteOf } from '../lib/colors';
import { CORE_HEIGHT, TILE_TOP, YARD_TOP } from './boardMesh';
import { FLAT } from './shapes';
import * as paint from './textures';

const CYAN = new Color('#35d9ff');
const VIOLET = new Color('#8a5cff');
/** Glows that follow each pulse of light round the track, head first. */
const TAIL = 5;
const DUST = 150;

/** A flat ring whose texture runs round it, so dashes can be repeated along it. */
function bandGeometry(inner: number, outer: number, repeats: number): RingGeometry {
  const segments = 128;
  const geometry = new RingGeometry(inner, outer, segments, 1);
  const uv = geometry.getAttribute('uv');
  for (let ring = 0; ring <= 1; ring++) {
    for (let i = 0; i <= segments; i++) uv.setXY(ring * (segments + 1) + i, (i / segments) * repeats, ring);
  }
  geometry.rotateX(FLAT);
  return geometry;
}

interface Band {
  mesh: Mesh;
  material: MeshBasicMaterial;
  speed: number;
  strength: number;
  /** Fixed colour for the rings round the yards; null follows the turn. */
  color: Color | null;
}

export class Scenery {
  readonly group = new Group();
  private readonly owned: { dispose(): void }[] = [];
  private readonly dashes: Texture;
  private readonly blocks: Texture;

  private readonly bands: Band[] = [];
  private readonly boardParts = new Group();
  private readonly orbits: Mesh[] = [];
  private readonly orbitMaterial: MeshBasicMaterial;

  private readonly dust: ShaderMaterial;

  private track: { x: number; y: number }[] = [];
  private runners: InstancedMesh | null = null;
  private readonly runnerGeometry: PlaneGeometry;
  private readonly runnerMaterial: MeshBasicMaterial;
  private readonly matrix = new Matrix4();
  private readonly tint = new Color();

  private readonly core = new Group();
  private readonly coreRings: Mesh[] = [];
  private readonly coreMaterial: MeshBasicMaterial;
  private readonly beamMaterial: MeshBasicMaterial;

  constructor(textures: { dot: Texture; beam: Texture }) {
    this.dashes = paint.dashes();
    this.dashes.wrapS = RepeatWrapping;
    this.blocks = paint.dashes();
    this.blocks.wrapS = RepeatWrapping;
    this.owned.push(this.dashes, this.blocks);

    // ----- the sky -------------------------------------------------------------
    const skyTexture = paint.nebula();
    const skyGeometry = new SphereGeometry(230, 40, 20);
    const skyMaterial = new MeshBasicMaterial({ map: skyTexture, side: BackSide, depthWrite: false, depthTest: false });
    const sky = new Mesh(skyGeometry, skyMaterial);
    sky.renderOrder = -10;
    sky.name = 'sky';
    this.group.add(sky);
    this.owned.push(skyTexture, skyGeometry, skyMaterial);

    // Two faint orbits, far out.
    this.orbitMaterial = new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    for (const [radius, tiltX, tiltZ] of [[64, 1.2, 0.25], [92, 1.42, -0.4]]) {
      const geometry = new TorusGeometry(radius, 0.1, 6, 220);
      const orbit = new Mesh(geometry, this.orbitMaterial);
      orbit.rotation.set(tiltX, 0, tiltZ);
      orbit.position.y = -6;
      this.orbits.push(orbit);
      this.group.add(orbit);
      this.owned.push(geometry);
    }
    this.owned.push(this.orbitMaterial);

    // ----- dust drifting up through the light ---------------------------------
    const dustGeometry = new BufferGeometry();
    const at: number[] = [];
    const seeds: number[] = [];
    for (let i = 0; i < DUST; i++) {
      const angle = Math.random() * Math.PI * 2;
      const reach = 3 + Math.sqrt(Math.random()) * 17;
      at.push(Math.cos(angle) * reach, Math.random() * 13, Math.sin(angle) * reach);
      seeds.push(Math.random());
    }
    dustGeometry.setAttribute('position', new Float32BufferAttribute(at, 3));
    dustGeometry.setAttribute('aSeed', new Float32BufferAttribute(seeds, 1));
    this.dust = new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uColor: { value: new Color() } },
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime;
        uniform float uScale;
        varying float vLight;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + uTime * (0.18 + aSeed * 0.4), 13.0) - 3.0;
          p.x += sin(uTime * 0.3 + aSeed * 30.0) * 0.4;
          vLight = smoothstep(-3.0, -1.0, p.y) * smoothstep(10.0, 6.0, p.y) * (0.45 + 0.55 * sin(uTime * 1.7 + aSeed * 50.0));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (0.07 + aSeed * 0.1) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vLight;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, d);
          gl_FragColor = vec4(uColor * a * a * vLight, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const dust = new Points(dustGeometry, this.dust);
    dust.frustumCulled = false;
    this.group.add(dust);
    this.owned.push(dustGeometry, this.dust);

    // ----- light racing round the track -------------------------------------------
    this.runnerGeometry = new PlaneGeometry(1, 1);
    this.runnerGeometry.rotateX(FLAT);
    this.runnerMaterial = new MeshBasicMaterial({
      map: textures.dot,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.owned.push(this.runnerGeometry, this.runnerMaterial);

    // ----- the core over the centre ------------------------------------------------
    this.coreMaterial = new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    for (const radius of [0.62, 0.8, 0.98]) {
      const geometry = new TorusGeometry(radius, 0.016, 6, 72);
      const ring = new Mesh(geometry, this.coreMaterial);
      this.coreRings.push(ring);
      this.core.add(ring);
      this.owned.push(geometry);
    }
    this.beamMaterial = new MeshBasicMaterial({
      map: textures.beam,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      opacity: 0.5,
    });
    const beamGeometry = new CylinderGeometry(0.035, 0.11, 4.4, 20, 1, true);
    beamGeometry.translate(0, 2.2, 0);
    const beam = new Mesh(beamGeometry, this.beamMaterial);
    beam.position.y = -0.55;
    this.core.add(beam);
    this.core.position.y = CORE_HEIGHT + 0.6;
    this.group.add(this.core, this.boardParts);
    this.owned.push(this.coreMaterial, this.beamMaterial, beamGeometry);
  }

  /** Pixels that one world unit covers at a distance of one unit. */
  setScale(scale: number): void {
    this.dust.uniforms.uScale.value = scale;
  }

  /** Lay out whatever depends on the shape of the board. */
  setBoard(geo: BoardGeometry, seatColors: (string | null)[]): void {
    for (const band of this.bands) {
      band.mesh.geometry.dispose();
      band.material.dispose();
    }
    this.bands.length = 0;
    this.boardParts.clear();
    this.runners?.dispose();

    const reach = Math.max(...geo.outline.map((point) => Math.hypot(point.x, point.y)));
    const add = (
      inner: number,
      width: number,
      repeats: number,
      texture: Texture | null,
      speed: number,
      strength: number,
      color: Color | null,
    ): Mesh => {
      const material = new MeshBasicMaterial({
        map: texture,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        side: DoubleSide,
      });
      const mesh = new Mesh(bandGeometry(inner, inner + width, repeats), material);
      this.bands.push({ mesh, material, speed, strength, color });
      this.boardParts.add(mesh);
      return mesh;
    };

    // Rings turning around the board, a little below its top.
    const rings: [number, number, number, Texture | null, number, number][] = [
      [reach + 1.0, 0.05, 1, null, 0, 0.7],
      [reach + 1.35, 0.2, 36, this.blocks, 0.05, 0.5],
      [reach + 2.3, 0.07, 150, this.dashes, -0.035, 0.8],
      [reach + 3.6, 0.04, 1, null, 0, 0.45],
      [reach + 3.85, 0.3, 12, this.blocks, -0.02, 0.2],
    ];
    for (const [inner, width, repeats, texture, speed, strength] of rings) {
      add(inner, width, repeats, texture, speed, strength, null).position.y = -0.3;
    }

    // A slow dashed ring round each yard, in its player's colour.
    geo.yards.forEach((yard, arm) => {
      const taken = seatColors[arm] !== null;
      const color = new Color(paletteOf(seatColors[arm]).main);
      const mesh = add(yard.radius + 0.2, 0.06, 44, this.dashes, arm % 2 === 0 ? 0.12 : -0.12, taken ? 1.3 : 0.25, color);
      mesh.position.set(yard.center.x, YARD_TOP + 0.03, yard.center.y);
    });

    this.track = geo.track;
    this.runners = new InstancedMesh(this.runnerGeometry, this.runnerMaterial, geo.arms * TAIL);
    this.runners.instanceMatrix.setUsage(DynamicDrawUsage);
    this.runners.frustumCulled = false;
    this.boardParts.add(this.runners);
  }

  /** `coreSize` is 1 normally and falls to 0 while the die hangs over the centre. */
  update(time: number, turn: Color, flash: number, coreSize: number): void {
    this.dust.uniforms.uTime.value = time;
    (this.dust.uniforms.uColor.value as Color).copy(CYAN).lerp(turn, 0.5).multiplyScalar(0.9);

    for (const band of this.bands) {
      band.mesh.rotation.y = time * band.speed;
      if (band.color) band.material.color.copy(band.color).multiplyScalar(band.strength);
      else band.material.color.copy(CYAN).lerp(turn, 0.65).multiplyScalar(band.strength * (1 + flash * 0.8));
    }

    this.orbitMaterial.color.copy(VIOLET).lerp(turn, 0.3).multiplyScalar(0.55);
    this.orbits.forEach((orbit, i) => {
      orbit.rotation.z += (i === 0 ? 0.0004 : -0.0003);
    });

    // Pulses of light on the track: one per arm, each with a fading tail.
    const runners = this.runners;
    const length = this.track.length;
    if (runners && length > 0) {
      const arms = runners.count / TAIL;
      for (let r = 0; r < arms; r++) {
        for (let t = 0; t < TAIL; t++) {
          const at = (((time * 5.5 + (r * length) / arms - t * 0.5) % length) + length) % length;
          const i = Math.floor(at);
          const k = at - i;
          const a = this.track[i];
          const b = this.track[(i + 1) % length];
          const size = 1.7 - t * 0.2;
          this.matrix.makeScale(size, 1, size).setPosition(a.x + (b.x - a.x) * k, TILE_TOP + 0.03, a.y + (b.y - a.y) * k);
          runners.setMatrixAt(r * TAIL + t, this.matrix);
          runners.setColorAt(r * TAIL + t, this.tint.copy(turn).lerp(CYAN, 0.35).multiplyScalar(0.75 * (1 - t / TAIL) ** 1.5));
        }
      }
      runners.instanceMatrix.needsUpdate = true;
      if (runners.instanceColor) runners.instanceColor.needsUpdate = true;
    }

    // The core: three rings tumbling round the crystal, and a thread of light above it.
    this.core.scale.setScalar(Math.max(coreSize, 0.001));
    this.core.position.y = CORE_HEIGHT + 0.6 + Math.sin(time * 1.6) * 0.06;
    this.coreMaterial.color.copy(turn).lerp(CYAN, 0.25).multiplyScalar(2.1 + flash * 2);
    this.beamMaterial.color.copy(turn).multiplyScalar(1.3 + flash * 2);
    this.coreRings[0].rotation.set(time * 1.3, time * 0.7, 0);
    this.coreRings[1].rotation.set(0.6 + time * -0.9, 0, time * 1.1);
    this.coreRings[2].rotation.set(1.57 + Math.sin(time * 0.5) * 0.3, time * 0.5, 0);
  }

  dispose(): void {
    for (const band of this.bands) {
      band.mesh.geometry.dispose();
      band.material.dispose();
    }
    this.runners?.dispose();
    for (const thing of this.owned) thing.dispose();
  }
}
