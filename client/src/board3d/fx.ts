/**
 * Short-lived effects: sparks, shock rings and light beams. Everything is
 * drawn additively, so it reads as light.
 */

import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  Points,
  RingGeometry,
  ShaderMaterial,
  type Texture,
  Vector3,
} from 'three';
import { FLAT } from './shapes';

const MAX_SPARKS = 420;

interface Spark {
  life: number;
  span: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  r: number;
  g: number;
  b: number;
  floor: number;
}

interface Wave {
  mesh: Mesh;
  material: MeshBasicMaterial;
  age: number;
  span: number;
  from: number;
  to: number;
  /** Beams stretch upward instead of widening. */
  beam: boolean;
}

export interface BurstOptions {
  count: number;
  speed: number;
  /** Extra upward push. */
  lift?: number;
  life?: number;
  size?: number;
  /** Mix this share of white sparks in. */
  white?: number;
  gravity?: boolean;
}

export class Fx {
  readonly group = new Group();
  private readonly sparks: Spark[] = [];
  private readonly geometry = new BufferGeometry();
  private readonly positions = new Float32Array(MAX_SPARKS * 3);
  private readonly colors = new Float32Array(MAX_SPARKS * 4);
  private readonly sizes = new Float32Array(MAX_SPARKS);
  private readonly sparkMaterial: ShaderMaterial;
  private readonly waves: Wave[] = [];
  private readonly ringGeometry = new RingGeometry(0.86, 1, 64);
  private readonly beamGeometry = new CylinderGeometry(1, 1, 1, 32, 1, true);

  constructor(private readonly beamFade: Texture) {
    this.geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3).setUsage(DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new Float32BufferAttribute(this.colors, 4).setUsage(DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new Float32BufferAttribute(this.sizes, 1).setUsage(DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    this.sparkMaterial = new ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute float aSize;
        uniform float uScale;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, d);
          gl_FragColor = vec4(vColor.rgb * a * a * vColor.a, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const points = new Points(this.geometry, this.sparkMaterial);
    points.frustumCulled = false;
    this.group.add(points);
    this.ringGeometry.rotateX(FLAT);
    this.beamGeometry.translate(0, 0.5, 0);
  }

  /** Pixels that one world unit covers at a distance of one unit. */
  setScale(scale: number): void {
    this.sparkMaterial.uniforms.uScale.value = scale;
  }

  burst(at: Vector3, color: Color, options: BurstOptions): void {
    const { count, speed, lift = 0, life = 0.7, size = 0.16, white = 0.3, gravity = true } = options;
    for (let i = 0; i < count && this.sparks.length < MAX_SPARKS; i++) {
      const around = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.9 + 0.1;
      const push = speed * (0.45 + Math.random() * 0.75);
      const pale = Math.random() < white;
      this.sparks.push({
        life: 0,
        span: life * (0.6 + Math.random() * 0.7),
        x: at.x,
        y: at.y,
        z: at.z,
        vx: Math.cos(around) * push,
        vy: up * push * 0.8 + lift,
        vz: Math.sin(around) * push,
        size: size * (0.6 + Math.random() * 0.9),
        r: pale ? 1.6 : color.r * 2.2,
        g: pale ? 1.6 : color.g * 2.2,
        b: pale ? 1.6 : color.b * 2.2,
        floor: gravity ? 0.1 : -100,
      });
    }
  }

  /** A ring on the floor that widens from `from` to `to` and fades. */
  ring(at: Vector3, color: Color, from: number, to: number, span = 0.55, strength = 1.6): void {
    const material = new MeshBasicMaterial({
      color: color.clone().multiplyScalar(strength),
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    const mesh = new Mesh(this.ringGeometry, material);
    mesh.position.copy(at);
    this.group.add(mesh);
    this.waves.push({ mesh, material, age: 0, span, from, to, beam: false });
  }

  /** A column of light that shoots up and thins out. */
  beam(at: Vector3, color: Color, radius: number, height: number, span = 0.6): void {
    const material = new MeshBasicMaterial({
      color: color.clone().multiplyScalar(1.4),
      map: this.beamFade,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    const mesh = new Mesh(this.beamGeometry, material);
    mesh.position.copy(at);
    this.group.add(mesh);
    this.waves.push({ mesh, material, age: 0, span, from: radius, to: height, beam: true });
  }

  update(dt: number): void {
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const wave = this.waves[i];
      wave.age += dt;
      const k = Math.min(1, wave.age / wave.span);
      const out = 1 - (1 - k) * (1 - k);
      if (wave.beam) {
        const width = wave.from * (1 - k * 0.7);
        wave.mesh.scale.set(width, wave.to * (0.35 + out * 0.65), width);
      } else {
        const width = wave.from + (wave.to - wave.from) * out;
        wave.mesh.scale.set(width, 1, width);
      }
      wave.material.opacity = 1 - k * k;
      if (k >= 1) {
        this.group.remove(wave.mesh);
        wave.material.dispose();
        this.waves.splice(i, 1);
      }
    }

    let n = 0;
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      if (s.life >= s.span) {
        this.sparks.splice(i, 1);
        continue;
      }
      if (s.floor > -50) s.vy -= 9 * dt;
      const drag = 1 - 1.6 * dt;
      s.vx *= drag;
      s.vz *= drag;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < s.floor) {
        s.y = s.floor;
        s.vy *= -0.45;
      }
    }
    for (const s of this.sparks) {
      const k = s.life / s.span;
      this.positions[n * 3] = s.x;
      this.positions[n * 3 + 1] = s.y;
      this.positions[n * 3 + 2] = s.z;
      this.colors[n * 4] = s.r;
      this.colors[n * 4 + 1] = s.g;
      this.colors[n * 4 + 2] = s.b;
      this.colors[n * 4 + 3] = 1 - k * k;
      this.sizes[n] = s.size * (1 - k * 0.5);
      n++;
    }
    this.geometry.setDrawRange(0, n);
    if (n > 0 || this.hadSparks) {
      this.geometry.attributes.position.needsUpdate = true;
      this.geometry.attributes.aColor.needsUpdate = true;
      this.geometry.attributes.aSize.needsUpdate = true;
    }
    this.hadSparks = n > 0;
  }

  private hadSparks = false;

  dispose(): void {
    for (const wave of this.waves) wave.material.dispose();
    this.geometry.dispose();
    this.sparkMaterial.dispose();
    this.ringGeometry.dispose();
    this.beamGeometry.dispose();
  }
}
