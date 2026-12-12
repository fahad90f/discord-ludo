/**
 * The 3D view of the game: one scene holding the board, the pieces, the die
 * and the effects, drawn on a canvas that fills the window.
 *
 * The game logic lives elsewhere. This class is handed the same description of
 * the moment as the flat board (where each token stands, which one is walking,
 * who is to move) and turns every change into motion.
 */

import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HalfFloatType,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  OctahedronGeometry,
  PMREMGenerator,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  PointsMaterial,
  Quaternion,
  RepeatWrapping,
  RingGeometry,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { YARD, homeStep } from '../../../shared/board';
import { TIMING } from '../../../shared/timing';
import { type BoardGeometry, buildBoard, homePoint, tokenPoint } from '../board/geometry';
import { type BoardToken, placeTokens } from '../board/placement';
import { paletteOf } from '../lib/colors';
import type { Effect } from '../lib/store';
import { type BoardMesh, CORE_HEIGHT, TILE_TOP, YARD_TOP, buildBoardMesh } from './boardMesh';
import { Fx } from './fx';
import { Scenery } from './scenery';
import { FLAT } from './shapes';
import * as paint from './textures';

export interface StageProps {
  arms: number;
  /** The seat drawn nearest the viewer. */
  homeSeat: number;
  /** Portrait layout: the six-arm board is turned to stand on a point. */
  tall: boolean;
  seatColors: (string | null)[];
  tokens: BoardToken[];
  moving?: string | null;
  leaping?: boolean;
  flying?: string[];
  glide?: Record<string, number>;
  movable?: ReadonlySet<string>;
  activeSeat?: number | null;
  stars: boolean;
  /** Per arm: its player may not turn for home yet. */
  locked?: readonly boolean[];
  effects?: Effect[];
  dice?: { value: number | null; rolls: number };
  /** Colour id of the player whose turn it is. */
  turnColor?: string | null;
  /** Lobby preview: the camera circles the board. */
  showcase?: boolean;
}

/** A rectangle in CSS pixels, measured from the canvas's top left corner. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Target {
  id: string;
  x: number;
  y: number;
  /** Radius of the token on screen. */
  r: number;
}

export interface StageHooks {
  /** Where each movable token is on screen; called on every frame while there are any. */
  onTargets?(targets: Target[]): void;
  /** The scene cannot keep up, or the graphics context went away. */
  onFail?(reason: 'slow' | 'lost'): void;
}

type Motion = 'hop' | 'leap' | 'slide' | 'warp' | 'home' | 'spawn';

interface Anim {
  kind: Motion;
  start: number;
  span: number;
  fx: number;
  fy: number;
  fz: number;
  fs: number;
  /** A one-off moment inside the motion (landing, re-appearing) has happened. */
  fired: boolean;
}

interface TokenView {
  id: string;
  colorId: string;
  color: Color;
  root: Group;
  body: Group;
  halo: Mesh;
  ping: Mesh;
  /** Where it is headed (or resting). */
  tx: number;
  ty: number;
  tz: number;
  ts: number;
  /** Where it is drawn right now. */
  px: number;
  py: number;
  pz: number;
  ps: number;
  anim: Anim | null;
  movable: boolean;
  seed: number;
}

interface TokenMaterials {
  body: MeshStandardMaterial;
  light: MeshBasicMaterial;
  pool: MeshBasicMaterial;
}

const NEUTRAL_TURN = new Color('#5b8cff');
const WHITE = new Color('#ffffff');
/** How high the padlock over a shut home column floats. */
const LOCK_HEIGHT = 0.7;
const UP = new Vector3(0, 1, 0);
const FOV = 30;
/** How much larger the pieces are than their drawing below. */
const PIECE = 1.22;
const DEG = Math.PI / 180;

/** Which way each face of the die points; opposite faces add up to seven. */
const FACE: Record<number, Vector3> = {
  1: new Vector3(0, 1, 0),
  6: new Vector3(0, -1, 0),
  2: new Vector3(1, 0, 0),
  5: new Vector3(-1, 0, 0),
  3: new Vector3(0, 0, 1),
  4: new Vector3(0, 0, -1),
};
/** Face values in the order a box geometry lists its sides: +x -x +y -y +z -z. */
const SIDE_VALUES = [2, 5, 1, 6, 3, 4];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const easeInOut = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

function bounceOut(k: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (k < 1 / d) return n * k * k;
  if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
  if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375;
  return n * (k -= 2.625 / d) * k + 0.984375;
}

const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** `?hq` in the address keeps full quality whatever the frame rate (for screenshots). */
const lockQuality = typeof location !== 'undefined' && new URLSearchParams(location.search).has('hq');
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 2, 500);
  private readonly fitCamera = new PerspectiveCamera(FOV, 1, 2, 500);
  private composer: EffectComposer | null = null;
  /** 0 full quality, 1 lighter, 2 no glow pass. */
  private quality: number;
  private slowTime = 0;
  private warmup = 0;
  private frameTime = 16;

  private readonly textures = {
    outline: paint.tileOutline(),
    fill: paint.tileFill(),
    star: paint.starGlyph(),
    chevron: paint.chevron(),
    dot: paint.softDot(),
    circuit: paint.circuit(),
    beam: paint.beamFade(),
    faces: [1, 2, 3, 4, 5, 6].map((value) => paint.dieFace(value)),
    digits: [1, 2, 3, 4, 5, 6].map((value) => paint.digit(value)),
    padlock: paint.padlock(),
  };
  private readonly owned: { dispose(): void }[] = [];
  private readonly fx: Fx;
  private readonly scenery: Scenery;

  private geo: BoardGeometry | null = null;
  private board: BoardMesh | null = null;
  private boardKey = '';
  private layoutKey = '';
  private props: StageProps | null = null;

  private readonly tokens = new Map<string, TokenView>();
  private readonly tokenLayer = new Group();
  private readonly tokenMaterials = new Map<string, TokenMaterials>();
  private readonly tokenGeometry: {
    body: BufferGeometry;
    base: BufferGeometry;
    halo: BufferGeometry;
    pool: BufferGeometry;
    ping: BufferGeometry;
  };
  private readonly pingMaterial: MeshBasicMaterial;
  private readonly seenEffects = new Set<number>();

  // The die.
  private readonly die = new Group();
  private readonly dieMaterials: MeshStandardMaterial[];
  private readonly dieGlow: MeshBasicMaterial;
  /** A ring of light that circles the die once it has landed. */
  private readonly dieRing: Mesh;
  private readonly dieRingMaterial: MeshBasicMaterial;
  /** The number rolled, floating above the die. */
  private readonly dieDigit: Sprite;
  private readonly dieDigitMaterial: SpriteMaterial;
  /** A padlock floating over each shut home column, one per arm. */
  private readonly locks: { sprite: Sprite; material: SpriteMaterial }[] = [];
  private lockKey = '';
  /** 1 normally; falls to 0 while the die hangs over the centre. */
  private coreSize = 1;
  private dieStart = -100;
  private dieShown = false;
  private dieLanded = true;
  /** Seconds after the throw at which the die starts to fade. */
  private dieLeave = 2.1;
  private readonly dieRest = new Quaternion();
  private readonly dieAxis = new Vector3(1, 0, 0);
  private readonly dieFrom = new Vector3();
  private lastRolls = -1;

  // The crystal over the centre, the turn marker and the lights.
  private readonly core: Mesh;
  private readonly coreMaterial: MeshStandardMaterial;
  private readonly marker = new Group();
  private readonly markerBand: MeshBasicMaterial;
  private readonly markerCurtain: MeshBasicMaterial;
  private markerShown = 0;
  private readonly turnLight = new PointLight('#ffffff', 0, 0, 1.8);
  private readonly turnColor = NEUTRAL_TURN.clone();
  private readonly turnTarget = NEUTRAL_TURN.clone();
  private flash = 0;
  private readonly stars: Points;
  private readonly grid: ShaderMaterial;

  // The camera.
  private view = { width: 1, height: 1, rect: { left: 0, top: 0, width: 1, height: 1 } as Rect };
  private virtualHeight = 1;
  private distance = 30;
  private targetZ = 0;
  private elevation = 52 * DEG;
  private shake = 0;
  private readonly pointer = new Vector2();
  private readonly parallax = new Vector2();
  private showcase = false;

  private time = 0;
  private last = 0;
  private raf = 0;
  private disposed = false;
  private readonly scratch = new Vector3();
  private readonly scratchColor = new Color();
  private targetsOut: Target[] = [];
  private hadTargets = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: StageHooks = {},
  ) {
    // Throws when the browser cannot give us a graphics context.
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor('#05070d');
    this.quality = coarse && !lockQuality ? 1 : 0;

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const environment = pmrem.fromScene(room, 0.04);
    this.scene.environment = environment.texture;
    this.scene.environmentIntensity = 0.5;
    this.owned.push(environment, pmrem, room);

    // ----- lights -----------------------------------------------------------
    this.scene.add(new HemisphereLight('#c4d6ff', '#080a12', 0.8));
    const key = new DirectionalLight('#ffffff', 1.9);
    key.position.set(7, 16, 9);
    const rim = new DirectionalLight('#6aa6ff', 1.4);
    rim.position.set(-9, 7, -12);
    this.turnLight.position.set(0, 3.4, 0);
    this.scene.add(key, rim, this.turnLight);

    // ----- backdrop: stars, and a grid far below the board --------------------
    const starGeometry = new BufferGeometry();
    const starAt: number[] = [];
    const starColor: number[] = [];
    for (let i = 0; i < 900; i++) {
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const distance = 70 + Math.random() * 110;
      const flat = Math.sqrt(1 - u * u);
      starAt.push(Math.cos(a) * flat * distance, u * distance, Math.sin(a) * flat * distance);
      const tint = Math.random();
      const bright = 0.35 + Math.random() * 0.9;
      starColor.push(bright * (0.7 + tint * 0.3), bright * 0.85, bright * (1 - tint * 0.25));
    }
    starGeometry.setAttribute('position', new Float32BufferAttribute(starAt, 3));
    starGeometry.setAttribute('color', new Float32BufferAttribute(starColor, 3));
    const starMaterial = new PointsMaterial({
      size: 1.5,
      map: this.textures.dot,
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.stars = new Points(starGeometry, starMaterial);
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
    this.owned.push(starGeometry, starMaterial);

    const gridGeometry = new PlaneGeometry(520, 520);
    gridGeometry.rotateX(FLAT);
    this.grid = new ShaderMaterial({
      uniforms: { uColor: { value: new Color('#2f62c8') }, uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vAt;
        void main() {
          vAt = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uTime;
        varying vec2 vAt;
        void main() {
          vec2 cell = vAt / 6.0;
          vec2 near = abs(fract(cell - 0.5) - 0.5) / fwidth(cell);
          float line = 1.0 - min(min(near.x, near.y), 1.0);
          float reach = length(vAt);
          float fade = smoothstep(150.0, 20.0, reach);
          // A slow ripple of light running outward from under the board.
          float wave = 0.55 + 0.45 * sin(reach * 0.22 - uTime * 0.9);
          gl_FragColor = vec4(uColor * line * fade * wave * 0.3, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const grid = new Mesh(gridGeometry, this.grid);
    grid.position.y = -9;
    this.scene.add(grid);
    this.owned.push(gridGeometry, this.grid);

    // ----- pieces -------------------------------------------------------------
    const profile: Vector2[] = [
      [0, 0], [0.27, 0], [0.3, 0.03], [0.3, 0.07], [0.25, 0.11], [0.17, 0.17], [0.125, 0.3], [0.105, 0.46],
      [0.15, 0.5], [0.16, 0.535], [0.11, 0.57], [0.09, 0.595],
    ].map(([x, y]) => new Vector2(x, y));
    for (let i = 0; i <= 10; i++) {
      const a = (-58 + (148 * i) / 10) * DEG;
      profile.push(new Vector2(Math.max(0, Math.cos(a) * 0.175), 0.745 + Math.sin(a) * 0.175));
    }
    const base = new TorusGeometry(0.315, 0.032, 8, 40);
    base.rotateX(Math.PI / 2);
    const halo = new TorusGeometry(0.29, 0.016, 6, 40);
    halo.rotateX(Math.PI / 2);
    const pool = new PlaneGeometry(1.5, 1.5);
    pool.rotateX(FLAT);
    const ping = new RingGeometry(0.4, 0.5, 48);
    ping.rotateX(FLAT);
    const body = new LatheGeometry(profile, 28);
    for (const geometry of [body, base, halo]) geometry.scale(PIECE, PIECE, PIECE);
    this.tokenGeometry = { body, base, halo, pool, ping };
    this.pingMaterial = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    this.owned.push(...Object.values(this.tokenGeometry), this.pingMaterial);
    this.scene.add(this.tokenLayer);

    // ----- the die ------------------------------------------------------------
    const dieGeometry = new RoundedBoxGeometry(1.9, 1.9, 1.9, 4, 0.26);
    this.dieMaterials = SIDE_VALUES.map(
      (value) =>
        new MeshStandardMaterial({
          color: '#0b1122',
          metalness: 0.9,
          roughness: 0.14,
          emissive: '#ffffff',
          emissiveMap: this.textures.faces[value - 1],
          emissiveIntensity: 3,
        }),
    );
    this.die.add(new Mesh(dieGeometry, this.dieMaterials));
    this.dieGlow = new MeshBasicMaterial({
      map: this.textures.dot,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      opacity: 0.55,
    });
    const dieGlowGeometry = new PlaneGeometry(5, 5);
    const dieGlow = new Mesh(dieGlowGeometry, this.dieGlow);
    dieGlow.name = 'glow';
    this.die.add(dieGlow);
    this.die.visible = false;
    this.scene.add(this.die);
    this.owned.push(dieGeometry, dieGlowGeometry, this.dieGlow, ...this.dieMaterials);

    const dieRingGeometry = new TorusGeometry(1.85, 0.022, 6, 96);
    this.dieRingMaterial = new MeshBasicMaterial({ transparent: true, blending: AdditiveBlending, depthWrite: false });
    this.dieRing = new Mesh(dieRingGeometry, this.dieRingMaterial);
    this.dieRing.visible = false;
    this.dieDigitMaterial = new SpriteMaterial({
      map: this.textures.digits[0],
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.dieDigit = new Sprite(this.dieDigitMaterial);
    this.dieDigit.visible = false;
    this.dieDigit.renderOrder = 5;
    this.scene.add(this.dieRing, this.dieDigit);
    this.owned.push(dieRingGeometry, this.dieRingMaterial, this.dieDigitMaterial);

    // ----- the centre crystal and the turn marker -----------------------------
    const coreGeometry = new OctahedronGeometry(0.34);
    this.coreMaterial = new MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#ffffff',
      emissiveIntensity: 1.5,
      metalness: 0.1,
      roughness: 0.15,
      flatShading: true,
    });
    this.core = new Mesh(coreGeometry, this.coreMaterial);
    this.core.position.y = CORE_HEIGHT + 0.6;
    this.scene.add(this.core);

    const dashes = paint.beamFade();
    const bandTexture = paint.dashes();
    bandTexture.wrapS = RepeatWrapping;
    bandTexture.repeat.set(14, 1);
    this.markerBand = new MeshBasicMaterial({
      map: bandTexture,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
    });
    this.markerCurtain = new MeshBasicMaterial({
      map: dashes,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      side: DoubleSide,
      opacity: 0.3,
    });
    const bandGeometry = new CylinderGeometry(1, 1, 0.09, 96, 1, true);
    const curtainGeometry = new CylinderGeometry(1, 1, 1, 64, 1, true);
    curtainGeometry.translate(0, 0.5, 0);
    const band = new Mesh(bandGeometry, this.markerBand);
    band.name = 'band';
    band.position.y = 0.16;
    const curtain = new Mesh(curtainGeometry, this.markerCurtain);
    curtain.name = 'curtain';
    curtain.scale.y = 0.9;
    this.marker.add(band, curtain);
    this.marker.visible = false;
    this.scene.add(this.marker);
    this.owned.push(coreGeometry, this.coreMaterial, dashes, bandTexture, this.markerBand, this.markerCurtain, bandGeometry, curtainGeometry);

    this.fx = new Fx(this.textures.beam);
    this.scenery = new Scenery(this.textures);
    this.scene.add(this.scenery.group, this.fx.group);

    canvas.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('pointermove', this.onPointer, { passive: true });

    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ----- what the game tells us ---------------------------------------------

  setProps(props: StageProps): void {
    if (this.disposed) return;
    const rotation = (props.arms === 6 && props.tall ? 60 : 90) - props.homeSeat * (360 / props.arms);
    const layoutKey = `${props.arms}|${rotation}`;
    const boardKey = `${layoutKey}|${props.seatColors.join(',')}|${props.stars}`;
    const moved = layoutKey !== this.layoutKey;

    if (boardKey !== this.boardKey) {
      if (moved || !this.geo) this.geo = buildBoard(props.arms, rotation);
      if (this.board) {
        this.scene.remove(this.board.group);
        this.board.dispose();
      }
      this.board = buildBoardMesh(this.geo, props.seatColors, props.stars, this.textures);
      this.scene.add(this.board.group);
      this.scenery.setBoard(this.geo, props.seatColors);
      this.boardKey = boardKey;
      this.layoutKey = layoutKey;
      this.lockKey = '';
    }
    this.setLocks(props);
    const geo = this.geo!;
    this.showcase = props.showcase ?? false;
    if (moved) this.refit();

    // ----- pieces -------------------------------------------------------------
    const placed = placeTokens(geo, props.tokens, props.moving);
    const home = homeStep(geo.arms);
    const seen = new Set<string>();
    props.tokens.forEach((token, index) => {
      seen.add(token.id);
      const spot = placed.get(token.id)!;
      let ground = TILE_TOP;
      if (token.step === YARD) ground = YARD_TOP;
      else if (token.step === home) ground = 0.02 + (CORE_HEIGHT * 0.42) / geo.apothem;

      let view = this.tokens.get(token.id);
      if (view && view.colorId !== token.color) {
        this.removeToken(view);
        view = undefined;
      }
      if (!view) {
        view = this.addToken(token);
        this.place(view, spot.x, ground, spot.y, spot.scale);
        if (!reducedMotion) {
          view.anim = { kind: 'spawn', start: this.time + 0.25 + index * 0.035, span: 0.5, fx: spot.x, fy: ground, fz: spot.y, fs: spot.scale, fired: false };
        }
      } else if (moved) {
        view.anim = null;
        this.place(view, spot.x, ground, spot.y, spot.scale);
      } else if (
        Math.abs(view.tx - spot.x) > 1e-4 ||
        Math.abs(view.tz - spot.y) > 1e-4 ||
        Math.abs(view.ts - spot.scale) > 1e-4 ||
        Math.abs(view.ty - ground) > 1e-4
      ) {
        let kind: Motion = 'slide';
        let span: number = TIMING.land;
        const glide = props.glide?.[token.id];
        if (token.id === props.moving) {
          if (props.leaping) {
            kind = 'leap';
            span = glide ?? TIMING.leave;
          } else if (token.step === home) {
            kind = 'home';
            span = Math.max(glide ?? TIMING.step, 380);
          } else {
            kind = 'hop';
            span = glide ?? TIMING.step;
          }
        } else if (props.flying?.includes(token.id)) {
          kind = 'warp';
          span = glide ?? TIMING.capture;
        }
        view.anim = { kind, start: this.time, span: span / 1000, fx: view.px, fy: view.py, fz: view.pz, fs: view.ps, fired: false };
        view.tx = spot.x;
        view.ty = ground;
        view.tz = spot.y;
        view.ts = spot.scale;
        if (kind === 'warp') {
          this.fx.burst(this.scratch.set(view.px, view.py + 0.4, view.pz), view.color, { count: 26, speed: 3.2, life: 0.5 });
        }
      }
      view.movable = props.movable?.has(token.id) ?? false;
      view.ping.visible = view.movable;
    });
    for (const view of [...this.tokens.values()]) {
      if (!seen.has(view.id)) this.removeToken(view);
    }

    // ----- whose turn ----------------------------------------------------------
    const active = props.activeSeat ?? null;
    if (active !== null && geo.yards[active]) {
      const yard = geo.yards[active];
      this.marker.position.set(yard.center.x, TILE_TOP, yard.center.y);
      const radius = yard.radius + 0.2;
      this.marker.getObjectByName('band')!.scale.set(radius, 1, radius);
      this.marker.getObjectByName('curtain')!.scale.set(radius, 0.9, radius);
      if ((this.props?.activeSeat ?? null) !== active) this.markerShown = 0;
      this.marker.visible = true;
    } else {
      this.marker.visible = false;
    }
    this.turnTarget.copy(props.turnColor ? new Color(paletteOf(props.turnColor).main) : NEUTRAL_TURN);

    // ----- bursts ---------------------------------------------------------------
    const effects = props.effects ?? [];
    for (const effect of effects) {
      if (this.seenEffects.has(effect.id)) continue;
      this.seenEffects.add(effect.id);
      this.playEffect(effect);
    }
    if (this.seenEffects.size > 40) {
      const live = new Set(effects.map((effect) => effect.id));
      for (const id of this.seenEffects) if (!live.has(id)) this.seenEffects.delete(id);
    }

    // ----- the die ---------------------------------------------------------------
    if (props.dice) {
      const { value, rolls } = props.dice;
      if (this.lastRolls >= 0 && rolls > this.lastRolls && value) this.roll(value, active);
      else if (rolls < this.lastRolls) this.dieShown = false;
      this.lastRolls = rolls;
    }

    this.props = props;
  }

  /** Shut or open each arm's home column: dim it and hang a padlock over its first square. */
  private setLocks(props: StageProps): void {
    const geo = this.geo!;
    const shut = geo.homeColumn.map((_, arm) => Boolean(props.locked?.[arm]));
    const key = shut.map((on) => (on ? 1 : 0)).join('');
    // An empty key means the board was just rebuilt: set everything, announce nothing.
    const fresh = this.lockKey === '';
    if (key === this.lockKey) return;
    this.lockKey = key;
    this.board?.setLocked(shut);

    shut.forEach((on, arm) => {
      let lock = this.locks[arm];
      if (!lock) {
        const material = new SpriteMaterial({ map: this.textures.padlock, transparent: true, depthWrite: false });
        const sprite = new Sprite(material);
        sprite.scale.setScalar(0.7);
        sprite.visible = false;
        sprite.renderOrder = 4;
        this.scene.add(sprite);
        this.owned.push(material);
        lock = this.locks[arm] = { sprite, material };
      }
      const at = geo.homeColumn[arm][0];
      const color = new Color(paletteOf(props.seatColors[arm]).main);
      lock.sprite.position.set(at.x, LOCK_HEIGHT, at.y);
      lock.material.color.copy(color).lerp(WHITE, 0.4).multiplyScalar(1.5);
      if (lock.sprite.visible && !on && !fresh) {
        // The way home has just opened.
        const spot = this.scratch.set(at.x, LOCK_HEIGHT, at.y);
        this.fx.burst(spot, color, { count: 40, speed: 3.6, lift: 2.4, life: 0.8, size: 0.16, white: 0.4 });
        this.fx.ring(this.scratch.set(at.x, TILE_TOP + 0.05, at.y), color, 0.2, 1.9, 0.5, 1.3);
      }
      lock.sprite.visible = on;
    });
    for (let arm = shut.length; arm < this.locks.length; arm++) this.locks[arm].sprite.visible = false;
  }

  /** The canvas's size, and the part of it the board should sit in. */
  setViewport(width: number, height: number, rect: Rect): void {
    if (this.disposed || width < 2 || height < 2) return;
    this.view = { width, height, rect };
    this.applySize();
    this.refit();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    window.removeEventListener('pointermove', this.onPointer);
    for (const view of [...this.tokens.values()]) this.removeToken(view);
    for (const materials of this.tokenMaterials.values()) {
      materials.body.dispose();
      materials.light.dispose();
      materials.pool.dispose();
    }
    this.board?.dispose();
    this.fx.dispose();
    this.scenery.dispose();
    for (const thing of this.owned) thing.dispose();
    for (const texture of [...Object.values(this.textures)].flat()) texture.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    // Browsers only allow a handful of live contexts: hand this one back now, not at the next clean-up.
    if (!this.canvas.isConnected) this.renderer.forceContextLoss();
  }

  // ----- pieces -----------------------------------------------------------------

  private materialsFor(colorId: string): TokenMaterials {
    let materials = this.tokenMaterials.get(colorId);
    if (!materials) {
      const main = new Color(paletteOf(colorId).main);
      materials = {
        body: new MeshStandardMaterial({ color: main, metalness: 0.3, roughness: 0.24, emissive: main, emissiveIntensity: 0.16 }),
        // The rings are a paler, brighter shade, so a piece stands out even on its own colour.
        light: new MeshBasicMaterial({ color: main.clone().lerp(WHITE, 0.55).multiplyScalar(1.7) }),
        pool: new MeshBasicMaterial({
          map: this.textures.dot,
          color: main,
          transparent: true,
          blending: AdditiveBlending,
          depthWrite: false,
          opacity: 0.6,
        }),
      };
      this.tokenMaterials.set(colorId, materials);
    }
    return materials;
  }

  private addToken(token: BoardToken): TokenView {
    const materials = this.materialsFor(token.color);
    const geometry = this.tokenGeometry;
    const root = new Group();
    const body = new Group();
    const pawn = new Mesh(geometry.body, materials.body);
    const base = new Mesh(geometry.base, materials.light);
    base.position.y = 0.035 * PIECE;
    const halo = new Mesh(geometry.halo, materials.light);
    halo.position.y = 0.42 * PIECE;
    body.add(pawn, base, halo);
    const pool = new Mesh(geometry.pool, materials.pool);
    pool.position.y = 0.012;
    const ping = new Mesh(geometry.ping, this.pingMaterial);
    ping.position.y = 0.02;
    ping.visible = false;
    root.add(pool, ping, body);
    this.tokenLayer.add(root);
    const view: TokenView = {
      id: token.id,
      colorId: token.color,
      color: new Color(paletteOf(token.color).main),
      root,
      body,
      halo,
      ping,
      tx: 0,
      ty: 0,
      tz: 0,
      ts: 1,
      px: 0,
      py: 0,
      pz: 0,
      ps: 1,
      anim: null,
      movable: false,
      seed: Math.random() * 100,
    };
    this.tokens.set(token.id, view);
    return view;
  }

  private removeToken(view: TokenView): void {
    this.tokenLayer.remove(view.root);
    this.tokens.delete(view.id);
  }

  private place(view: TokenView, x: number, y: number, z: number, scale: number): void {
    view.tx = view.px = x;
    view.ty = view.py = y;
    view.tz = view.pz = z;
    view.ts = view.ps = scale;
  }

  private updateTokens(): void {
    const time = this.time;
    const pulse = (time * 1.1) % 1;
    this.pingMaterial.opacity = 0.9 * (1 - pulse);
    const pingScale = 1 + pulse * 1.1;

    for (const view of this.tokens.values()) {
      let x = view.tx;
      let y = view.ty;
      let z = view.tz;
      let scale = view.ts;
      let lift = 0;
      let spin = 0;
      let stretch = 1;

      const anim = view.anim;
      if (anim) {
        const k = clamp01((time - anim.start) / anim.span);
        const mix = (from: number, to: number, t: number) => from + (to - from) * t;
        switch (anim.kind) {
          case 'spawn': {
            const e = easeOut(k);
            scale = view.ts * e;
            lift = (1 - e) * 2.2;
            spin = (1 - e) * 5;
            if (time < anim.start) scale = 0;
            break;
          }
          case 'hop': {
            const e = easeInOut(k);
            x = mix(anim.fx, view.tx, e);
            y = mix(anim.fy, view.ty, e);
            z = mix(anim.fz, view.tz, e);
            scale = mix(anim.fs, view.ts, e);
            lift = Math.sin(Math.PI * k) * 0.55;
            stretch = 1 + Math.sin(Math.PI * k) * 0.14;
            break;
          }
          case 'leap': {
            const e = easeInOut(k);
            x = mix(anim.fx, view.tx, e);
            y = mix(anim.fy, view.ty, e);
            z = mix(anim.fz, view.tz, e);
            scale = mix(anim.fs, view.ts, e);
            lift = Math.sin(Math.PI * k) * 2.1;
            spin = e * Math.PI * 2;
            stretch = 1 + Math.sin(Math.PI * k) * 0.2;
            break;
          }
          case 'home': {
            const e = easeInOut(k);
            x = mix(anim.fx, view.tx, e);
            y = mix(anim.fy, view.ty, e);
            z = mix(anim.fz, view.tz, e);
            scale = mix(anim.fs, view.ts, e);
            lift = Math.sin(Math.PI * k) * 1.5;
            spin = e * Math.PI * 4;
            break;
          }
          case 'slide': {
            const e = easeOut(k);
            x = mix(anim.fx, view.tx, e);
            y = mix(anim.fy, view.ty, e);
            z = mix(anim.fz, view.tz, e);
            scale = mix(anim.fs, view.ts, e);
            break;
          }
          case 'warp': {
            // Knocked off the board: dissolve where it stood, then drop back
            // into the yard in a column of light.
            const split = 0.4;
            if (k < split) {
              const e = k / split;
              x = anim.fx;
              y = anim.fy;
              z = anim.fz;
              scale = anim.fs * (1 - easeInOut(e));
              lift = e * 0.9;
              spin = e * e * 14;
            } else {
              const e = easeOut((k - split) / (1 - split));
              if (!anim.fired) {
                anim.fired = true;
                this.fx.beam(this.scratch.set(view.tx, view.ty, view.tz), view.color, 0.5, 3.6, 0.55);
              }
              scale = view.ts * e;
              lift = (1 - e) * 1.6;
              spin = (1 - e) * 6;
            }
            break;
          }
        }
        // A token on the move leaves a trail of sparks.
        if (k < 1 && !reducedMotion && (anim.kind === 'hop' || anim.kind === 'leap' || anim.kind === 'home')) {
          this.fx.burst(this.scratch.set(x, y + lift + 0.4, z), view.color, { count: 1, speed: 0.5, life: 0.42, size: 0.11, gravity: false });
        }
        if (k >= 1) {
          if (anim.kind === 'hop' || anim.kind === 'leap') {
            const big = anim.kind === 'leap';
            this.fx.ring(this.scratch.set(view.tx, view.ty + 0.02, view.tz), view.color, 0.3, big ? 1.5 : 0.8, big ? 0.45 : 0.28, big ? 1.6 : 1);
            if (big) this.fx.burst(this.scratch.set(view.tx, view.ty + 0.1, view.tz), view.color, { count: 14, speed: 2.4, life: 0.45, size: 0.12 });
          }
          view.anim = null;
        }
      }

      const hover = reducedMotion ? 0.04 : 0.05 + Math.sin(time * 2.1 + view.seed) * 0.022;
      if (view.movable && !anim) lift += 0.16 + Math.sin(time * 6.5 + view.seed) * 0.08;

      view.px = x;
      view.py = y;
      view.pz = z;
      view.ps = scale;
      view.root.position.set(x, y, z);
      view.root.scale.setScalar(Math.max(scale, 0.0001));
      view.body.position.y = hover + lift;
      view.body.rotation.y = spin;
      view.body.scale.set(1 / Math.sqrt(stretch), stretch, 1 / Math.sqrt(stretch));
      view.halo.rotation.set(Math.sin(time * 1.3 + view.seed) * 0.32, 0, Math.cos(time * 1.3 + view.seed) * 0.32);
      if (view.movable) view.ping.scale.setScalar(pingScale);
    }
  }

  // ----- effects ------------------------------------------------------------------

  private playEffect(effect: Effect): void {
    const geo = this.geo;
    if (!geo) return;
    const color = new Color(paletteOf(effect.color).main);
    if (effect.kind === 'capture') {
      const at = tokenPoint(geo, effect.seat, effect.step, 1);
      const spot = new Vector3(at.x, TILE_TOP + 0.03, at.y);
      this.fx.ring(spot, color, 0.4, 3, 0.6, 2);
      this.fx.ring(spot, WHITE, 0.2, 1.7, 0.4, 1.4);
      spot.y += 0.3;
      this.fx.burst(spot, color, { count: 54, speed: 6, lift: 1.5, life: 0.8, size: 0.2 });
      if (!reducedMotion) this.shake = 1;
      this.flash = 1;
    } else {
      const at = homePoint(geo, effect.seat, 0, 1);
      const spot = new Vector3(at.x, 0.2, at.y);
      this.fx.beam(spot, color, 0.7, 6, 0.9);
      this.fx.ring(spot, color, 0.3, 2.6, 0.7, 1.8);
      spot.y += 0.4;
      this.fx.burst(spot, color, { count: 46, speed: 3.4, lift: 4.5, life: 1, size: 0.18, white: 0.5 });
      this.flash = 0.7;
    }
  }

  // ----- the die ---------------------------------------------------------------------

  private roll(value: number, activeSeat: number | null): void {
    const tilt = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.42);
    const yaw = new Quaternion().setFromAxisAngle(UP, 0.5);
    const up = new Quaternion().setFromUnitVectors(FACE[value], UP);
    this.dieRest.copy(tilt).multiply(yaw).multiply(up);
    this.dieAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    if (this.dieAxis.lengthSq() < 0.01) this.dieAxis.set(1, 0.4, 0.2);
    this.dieAxis.normalize();
    // Thrown in from the side of whoever is rolling.
    const yard = activeSeat !== null ? this.geo?.yards[activeSeat] : undefined;
    this.dieFrom.set((yard?.center.x ?? 0) * 0.55, 0, (yard?.center.y ?? 0) * 0.55);
    this.dieDigitMaterial.map = this.textures.digits[value - 1];
    this.dieStart = this.time;
    this.dieLeave = 2.1;
    this.dieShown = true;
    this.dieLanded = false;
    this.die.visible = true;
  }

  private updateDie(): void {
    const rest = CORE_HEIGHT + 2;
    const since = this.time - this.dieStart;
    const tumble = reducedMotion ? 0.3 : 0.82;
    const color = this.scratchColor.copy(this.turnColor);
    for (const material of this.dieMaterials) material.emissive.copy(color);
    this.dieGlow.color.copy(color);

    let size = 0;
    // A token setting off sends the die away early, so it never hides the move.
    if (this.dieShown && this.props?.moving && this.dieLeave > since) this.dieLeave = Math.max(since, tumble);
    const stay = this.dieLeave;
    if (this.dieShown && since < stay + 0.3) {
      const k = clamp01(since / tumble);
      const turns = (1 - easeOut(k)) * 15;
      this.die.quaternion.setFromAxisAngle(this.dieAxis, turns).premultiply(this.dieRest);
      const e = easeOut(k);
      const drop = (1 - bounceOut(k)) * 3.4;
      const bob = k >= 1 ? Math.sin((since - tumble) * 2.4) * 0.07 : 0;
      this.die.position.set(this.dieFrom.x * (1 - e), rest + drop + bob, this.dieFrom.z * (1 - e));
      size = easeOut(clamp01(since / 0.16));
      if (since > stay) size *= 1 - easeInOut(clamp01((since - stay) / 0.3));
      // A trail of sparks while it is still in the air.
      if (k < 1 && !reducedMotion) {
        this.fx.burst(this.die.position, this.turnColor, { count: 2, speed: 1.2, life: 0.4, size: 0.13, gravity: false });
      }
      if (k >= 1 && !this.dieLanded) {
        this.dieLanded = true;
        const at = this.scratch.set(0, CORE_HEIGHT + 0.25, 0);
        this.fx.ring(at, this.turnColor, 0.5, 4.2, 0.7, 1.5);
        at.y = rest;
        this.fx.burst(at, this.turnColor, { count: 30, speed: 4, life: 0.6, size: 0.15, gravity: false });
        this.flash = Math.max(this.flash, 0.8);
      }
    } else if (this.dieShown) {
      this.dieShown = false;
    }
    this.die.visible = size > 0.001;
    this.die.scale.setScalar(Math.max(size, 0.001));
    const glow = this.die.getObjectByName('glow');
    if (glow) glow.quaternion.copy(this.die.quaternion).invert().multiply(this.camera.quaternion);

    // Once it has landed: a ring of light around it, and the number above it.
    const settled = this.dieLanded ? size * easeOut(clamp01((since - tumble) / 0.25)) : 0;
    this.dieRing.visible = this.dieDigit.visible = settled > 0.001;
    if (settled > 0.001) {
      this.dieRing.position.copy(this.die.position);
      this.dieRing.scale.setScalar(settled);
      this.dieRing.rotation.set(1.2 + Math.sin(this.time * 0.9) * 0.35, this.time * 1.4, 0);
      this.dieRingMaterial.color.copy(color).multiplyScalar(2.4);
      this.dieDigit.position.set(this.die.position.x, this.die.position.y + 3.1, this.die.position.z);
      this.dieDigit.scale.setScalar(2.5 * settled);
      this.dieDigitMaterial.color.copy(color).lerp(WHITE, 0.45).multiplyScalar(1.7);
      this.dieDigitMaterial.opacity = settled;
    }

    // The crystal makes way for the die.
    const coreSize = 1 - size;
    this.coreSize = coreSize;
    this.core.scale.setScalar(Math.max(coreSize, 0.001));
    this.core.rotation.y = this.time * 0.9;
    this.core.rotation.x = Math.sin(this.time * 0.7) * 0.3;
    this.core.position.y = CORE_HEIGHT + 0.6 + Math.sin(this.time * 1.6) * 0.06;
  }

  // ----- the camera ----------------------------------------------------------------

  private applySize(): void {
    const { width, height } = this.view;
    const limit = this.quality === 0 ? 2 : this.quality === 1 ? 1.5 : 1;
    const ratio = Math.min(window.devicePixelRatio || 1, limit);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.buildComposer();
  }

  private buildComposer(): void {
    this.composer?.dispose();
    this.composer = null;
    if (this.quality >= 2) return;
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: this.quality === 0 ? 4 : 0 });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(new UnrealBloomPass(new Vector2(size.x, size.y), 0.45, 0.6, 1));
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  /** Find the camera distance at which the board just fills its rectangle. */
  private refit(): void {
    const board = this.board;
    if (!board) return;
    const { width, height, rect } = this.view;
    const offX = rect.left + rect.width / 2 - width / 2;
    const offY = rect.top + rect.height / 2 - height / 2;
    // The picture is cut from a larger one centred on the board's rectangle,
    // so the board sits in the middle of its rectangle, not of the window.
    const fullW = width + Math.abs(offX) * 2;
    const fullH = height + Math.abs(offY) * 2;
    this.camera.aspect = fullW / fullH;
    this.camera.setViewOffset(fullW, fullH, Math.abs(offX) - offX, Math.abs(offY) - offY, width, height);
    this.camera.updateProjectionMatrix();
    this.virtualHeight = fullH;
    const pixels = (fullH * this.renderer.getPixelRatio()) / (2 * Math.tan((FOV * DEG) / 2));
    this.fx.setScale(pixels);
    this.scenery.setScale(pixels);

    // Look down more steeply the taller the space is, so the board fills it.
    const shape = Math.min(Math.sin(64 * DEG), Math.max(Math.sin(47 * DEG), (rect.height / rect.width) * 0.88));
    this.elevation = Math.asin(shape);
    const fit = this.fitCamera;
    fit.aspect = fullW / fullH;
    fit.updateProjectionMatrix();
    const roomX = (rect.width / fullW) * 0.955;
    const roomY = (rect.height / fullH) * 0.93;

    const points: Vector3[] = [];
    if (this.showcase) {
      const reach = Math.max(...board.outline.map((p) => Math.hypot(p.x, p.y)));
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        points.push(new Vector3(Math.cos(a) * reach, 0, Math.sin(a) * reach), new Vector3(Math.cos(a) * reach, 1, Math.sin(a) * reach));
      }
    } else {
      for (const p of board.outline) points.push(new Vector3(p.x, 0, p.y), new Vector3(p.x, 1, p.y));
    }

    const sin = Math.sin(this.elevation);
    const cos = Math.cos(this.elevation);
    const tan = Math.tan((FOV * DEG) / 2);
    const probe = new Vector3();
    let targetZ = 0;
    const measure = (distance: number) => {
      let maxX = 0;
      let minY = Infinity;
      let maxY = -Infinity;
      fit.position.set(0, distance * sin, targetZ + distance * cos);
      fit.lookAt(0, 0, targetZ);
      fit.updateMatrixWorld();
      for (const point of points) {
        probe.copy(point).project(fit);
        maxX = Math.max(maxX, Math.abs(probe.x));
        minY = Math.min(minY, probe.y);
        maxY = Math.max(maxY, probe.y);
      }
      return { maxX, minY, maxY };
    };
    const fits = (distance: number): boolean => {
      // Slide the aim point until the board is centred top to bottom.
      for (let i = 0; i < 6; i++) {
        const { minY, maxY } = measure(distance);
        targetZ -= (((minY + maxY) / 2) * distance * tan) / sin;
      }
      const { maxX, minY, maxY } = measure(distance);
      return maxX <= roomX && (maxY - minY) / 2 <= roomY;
    };
    let near = 6;
    let far = 400;
    for (let i = 0; i < 24; i++) {
      const middle = (near + far) / 2;
      if (fits(middle)) far = middle;
      else near = middle;
    }
    fits(far);
    this.distance = far;
    this.targetZ = targetZ;
  }

  private updateCamera(dt: number): void {
    const time = this.time;
    const intro = reducedMotion ? 1 : easeOut(clamp01(time / 2));
    this.parallax.lerp(this.pointer, 1 - Math.exp(-dt * 3));

    let around = 0;
    let tilt = this.elevation;
    if (this.showcase) {
      around = time * 0.14;
    } else if (!reducedMotion) {
      around = Math.sin(time * 0.23) * 0.045 + this.parallax.x * 0.05;
      tilt += Math.sin(time * 0.31) * 0.012 - this.parallax.y * 0.025;
    }
    around += (1 - intro) * -1.1;
    tilt += (1 - intro) * 0.42;
    const distance = this.distance * (1 + (1 - intro) * 0.55);

    const flat = Math.cos(tilt) * distance;
    const camera = this.camera;
    camera.position.set(Math.sin(around) * flat, Math.sin(tilt) * distance, this.targetZ + Math.cos(around) * flat);
    if (this.shake > 0.001) {
      const power = this.shake * this.shake * 0.22;
      camera.position.x += Math.sin(time * 71) * power;
      camera.position.y += Math.cos(time * 83) * power;
      this.shake = Math.max(0, this.shake - dt * 3.2);
    }
    camera.lookAt(0, 0, this.targetZ);
  }

  // ----- the frame -------------------------------------------------------------------

  private readonly frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const elapsed = now - this.last;
    this.last = now;
    if (document.hidden) return;
    const dt = Math.min(elapsed, 100) / 1000;
    this.time += dt;
    this.watchSpeed(elapsed);

    // Whoever's turn it is colours the rim, the glow under the board and the light.
    this.turnColor.lerp(this.turnTarget, 1 - Math.exp(-dt * 5));
    this.flash = Math.max(0, this.flash - dt * 2.4);
    if (this.board) {
      this.board.rim.color.copy(this.turnColor).multiplyScalar(1.7 + this.flash * 1.5);
      this.board.underglow.color.copy(this.turnColor);
      this.board.underglow.opacity = 0.26 + Math.sin(this.time * 1.4) * 0.04 + this.flash * 0.25;
    }
    this.turnLight.color.copy(this.turnColor);
    this.turnLight.intensity = 9 + this.flash * 40;
    this.coreMaterial.emissive.copy(this.turnColor);
    this.grid.uniforms.uTime.value = this.time;
    (this.grid.uniforms.uColor.value as Color).copy(NEUTRAL_TURN).lerp(this.turnColor, 0.35);
    this.stars.rotation.y = this.time * 0.006;

    if (this.marker.visible) {
      this.markerShown = Math.min(1, this.markerShown + dt * 3);
      const band = this.marker.getObjectByName('band')!;
      band.rotation.y = -this.time * 0.8;
      this.markerBand.color.copy(this.turnColor).multiplyScalar(2.2 * this.markerShown);
      this.markerCurtain.color.copy(this.turnColor);
      this.markerCurtain.opacity = (0.2 + Math.sin(this.time * 3) * 0.06) * this.markerShown;
    }

    this.updateTokens();
    this.updateDie();
    this.locks.forEach((lock, arm) => {
      if (lock.sprite.visible) lock.sprite.position.y = LOCK_HEIGHT + Math.sin(this.time * 2.2 + arm * 1.3) * 0.06;
    });
    this.scenery.update(this.time, this.turnColor, this.flash, this.coreSize);
    this.fx.update(dt);
    this.updateCamera(dt);
    this.reportTargets();

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  };

  /** Tell the page where the pickable tokens are, so it can put buttons there. */
  private reportTargets(): void {
    const report = this.hooks.onTargets;
    if (!report) return;
    const out = this.targetsOut;
    out.length = 0;
    const { width, height } = this.view;
    const focal = this.virtualHeight / (2 * Math.tan((FOV * DEG) / 2));
    for (const view of this.tokens.values()) {
      if (!view.movable) continue;
      const at = this.scratch.set(view.px, view.py + 0.45 * view.ps, view.pz);
      const far = at.distanceTo(this.camera.position);
      at.project(this.camera);
      out.push({ id: view.id, x: (at.x * 0.5 + 0.5) * width, y: (0.5 - at.y * 0.5) * height, r: (0.62 * view.ps * focal) / far });
    }
    if (out.length > 0 || this.hadTargets) report(out);
    this.hadTargets = out.length > 0;
  }

  /** Step the quality down when frames take too long; give up if that is not enough. */
  private watchSpeed(elapsed: number): void {
    if (lockQuality || elapsed > 2000) return; // the tab was asleep
    this.warmup += elapsed;
    if (this.warmup < 1500) return; // loading and compiling
    this.frameTime += (Math.min(elapsed, 500) - this.frameTime) * 0.1;
    // Measured in time, not frames, so a slow device is noticed sooner rather than later.
    if (this.frameTime > 34) this.slowTime += elapsed;
    else this.slowTime = Math.max(0, this.slowTime - elapsed * 2);
    if (this.slowTime < 2500) return;
    this.slowTime = 0;
    if (this.quality < 2) {
      this.quality = this.frameTime > 120 ? 2 : this.quality + 1;
      this.frameTime = 16;
      this.warmup = 900;
      this.applySize();
      this.refit();
    } else if (this.frameTime > 90) {
      this.hooks.onFail?.('slow');
    }
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.hooks.onFail?.('lost');
  };

  private readonly onPointer = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') return;
    this.pointer.set((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1);
  };
}

