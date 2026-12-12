/**
 * The board as a 3D object: a dark slab with glowing squares, yards and a
 * crystal centre. Built once per layout; nothing in here moves.
 *
 * Board coordinates map straight onto the floor: board (x, y) is world
 * (x, 0, y), and one square is one unit.
 */

import {
  AdditiveBlending,
  BufferGeometry,
  CircleGeometry,
  Color,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Path,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  Shape,
  ShapeGeometry,
  type Texture,
  Vector3,
} from 'three';
import { BOARD_ROUNDING, type BoardGeometry, type Pt, YARD_ROUNDING, inset } from '../board/geometry';
import { paletteOf } from '../lib/colors';
import { FLAT, roundedShape } from './shapes';

/** Height of the top of a square, a yard pad and the tip of the centre. */
export const TILE_TOP = 0.1;
export const YARD_TOP = 0.12;
export const CORE_HEIGHT = 0.62;

export interface BoardTextures {
  outline: Texture;
  fill: Texture;
  star: Texture;
  chevron: Texture;
  dot: Texture;
  circuit: Texture;
}

export interface BoardMesh {
  group: Group;
  /** Materials that take the colour of whoever's turn it is. */
  rim: MeshBasicMaterial;
  underglow: MeshBasicMaterial;
  /** The board's outer edge, for fitting it on screen. */
  outline: Pt[];
  /** Dim the home column of every arm whose player may not enter it yet. */
  setLocked(locked: readonly boolean[]): void;
  dispose(): void;
}

const DARK = new Color('#0b0e16');
const UP = new Vector3(0, 1, 0);

/** A flat ring between a rounded polygon and the same polygon moved inward. */
function strip(polygon: Pt[], rounding: number, width: number): ShapeGeometry {
  const shape = roundedShape(polygon, rounding);
  const inner = roundedShape(inset(polygon, width), Math.max(0.05, rounding - width));
  shape.holes.push(new Path(inner.getPoints(12)));
  const geometry = new ShapeGeometry(shape, 12);
  geometry.rotateX(FLAT);
  return geometry;
}

function slab(shape: Shape, depth: number, bevel: number, top: number, curve: number): ExtrudeGeometry {
  const geometry = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: curve,
  });
  geometry.rotateX(FLAT);
  geometry.translate(0, top - depth - bevel, 0);
  return geometry;
}

function additive(map: Texture): MeshBasicMaterial {
  return new MeshBasicMaterial({ map, transparent: true, blending: AdditiveBlending, depthWrite: false });
}

export function buildBoardMesh(
  board: BoardGeometry,
  seatColors: (string | null)[],
  stars: boolean,
  textures: BoardTextures,
): BoardMesh {
  const group = new Group();
  const owned: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    owned.push(thing);
    return thing;
  };
  const add = (geometry: BufferGeometry, material: Material, y = 0): Mesh => {
    const mesh = new Mesh(keep(geometry), keep(material));
    mesh.position.y = y;
    group.add(mesh);
    return mesh;
  };
  const colorOf = (arm: number) => new Color(paletteOf(seatColors[arm]).main);
  const taken = (arm: number) => seatColors[arm] !== null;

  // ----- the slab -----------------------------------------------------------

  const outline = inset(board.outline, -BOARD_ROUNDING);
  const edge = roundedShape(outline, 1.1);
  add(slab(edge, 0.55, 0.1, 0, 10), new MeshStandardMaterial({ color: '#0a0e17', metalness: 0.8, roughness: 0.3 }));

  const top = new ShapeGeometry(edge, 10);
  top.rotateX(FLAT);
  const lines = keep(textures.circuit.clone());
  lines.repeat.set(0.5, 0.5);
  lines.needsUpdate = true;
  const circuit = additive(lines);
  circuit.color.set('#3d6ab8');
  circuit.opacity = 0.2;
  add(top, circuit, 0.004);

  const rim = new MeshBasicMaterial({ color: '#ffffff' });
  add(strip(outline, 1.1, 0.11), rim, 0.008);

  const underglow = additive(textures.dot);
  underglow.opacity = 0.3;
  const reach = Math.max(...outline.map((p) => Math.hypot(p.x, p.y)));
  const halo = new PlaneGeometry(reach * 3, reach * 3);
  halo.rotateX(FLAT);
  add(halo, underglow, -0.9);

  // ----- squares ------------------------------------------------------------

  const square = new Shape();
  const h = 0.445;
  const r = 0.16;
  square.moveTo(-h + r, -h);
  square.lineTo(h - r, -h);
  square.quadraticCurveTo(h, -h, h, -h + r);
  square.lineTo(h, h - r);
  square.quadraticCurveTo(h, h, h - r, h);
  square.lineTo(-h + r, h);
  square.quadraticCurveTo(-h, h, -h, h - r);
  square.lineTo(-h, -h + r);
  square.quadraticCurveTo(-h, -h, -h + r, -h);

  const cells = board.cells;
  const tiles = new InstancedMesh(
    keep(slab(square, 0.07, 0.015, TILE_TOP, 4)),
    keep(new MeshStandardMaterial({ color: '#ffffff', metalness: 0.6, roughness: 0.36 })),
    cells.length,
  );
  const quad = keep(new PlaneGeometry(1, 1));
  quad.rotateX(FLAT);

  const lit = cells.filter((cell) => cell.kind === 'start' || cell.kind === 'home');
  const starred = stars ? cells.filter((cell) => cell.kind === 'star' || cell.kind === 'start') : [];
  const gates = cells.filter((cell) => cell.kind === 'gate');
  const outlines = new InstancedMesh(quad, keep(additive(textures.outline)), cells.length);
  const fills = new InstancedMesh(quad, keep(additive(textures.fill)), Math.max(1, lit.length));
  const glyphs = new InstancedMesh(quad, keep(additive(textures.star)), Math.max(1, starred.length));
  const arrows = new InstancedMesh(quad, keep(additive(textures.chevron)), Math.max(1, gates.length));
  fills.count = lit.length;
  glyphs.count = starred.length;
  arrows.count = gates.length;

  const matrix = new Matrix4();
  const turn = new Quaternion();
  const position = new Vector3();
  const one = new Vector3(1, 1, 1);
  const place = (mesh: InstancedMesh, i: number, x: number, y: number, z: number, rot: number, color: Color) => {
    // Board angles turn clockwise seen from above; world angles the other way.
    turn.setFromAxisAngle(UP, (-rot * Math.PI) / 180);
    matrix.compose(position.set(x, y, z), turn, one);
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, color);
  };

  const steel = new Color('#182033');
  const trace = new Color('#4f7fd0').multiplyScalar(0.55);
  cells.forEach((cell, i) => {
    const mine = colorOf(cell.arm);
    const filled = cell.kind === 'start' || cell.kind === 'home';
    place(tiles, i, cell.x, 0, cell.y, cell.rot, filled ? mine.clone().lerp(DARK, 0.6) : steel);
    let line = trace;
    if (filled) line = mine.clone().multiplyScalar(taken(cell.arm) ? 1.5 : 0.35);
    else if (cell.kind === 'star' && stars) line = new Color('#ffffff').multiplyScalar(0.85);
    else if (cell.kind === 'gate') line = mine.clone().multiplyScalar(0.8);
    place(outlines, i, cell.x, TILE_TOP + 0.004, cell.y, cell.rot, line);
  });
  lit.forEach((cell, i) => {
    const strength = (cell.kind === 'start' ? 0.8 : 0.5) * (taken(cell.arm) ? 1 : 0.16);
    place(fills, i, cell.x, TILE_TOP + 0.005, cell.y, cell.rot, colorOf(cell.arm).multiplyScalar(strength));
  });
  starred.forEach((cell, i) => {
    place(glyphs, i, cell.x, TILE_TOP + 0.007, cell.y, 0, new Color('#ffffff').multiplyScalar(cell.kind === 'start' ? 1 : 1.2));
  });
  gates.forEach((cell, i) => {
    place(arrows, i, cell.x, TILE_TOP + 0.007, cell.y, cell.rot, colorOf(cell.arm).multiplyScalar(1.5));
  });
  for (const mesh of [tiles, outlines, fills, glyphs, arrows]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // Instances are spread over the whole board; the default bounds are one square.
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ----- yards --------------------------------------------------------------

  const radius = board.yards[0].radius;
  const dish = keep(new CircleGeometry(radius, 56));
  dish.rotateX(FLAT);
  const band = keep(new RingGeometry(radius - 0.08, radius, 72));
  band.rotateX(FLAT);
  const padRing = keep(new RingGeometry(0.35, 0.43, 40));
  padRing.rotateX(FLAT);
  const padFill = keep(new CircleGeometry(0.35, 32));
  padFill.rotateX(FLAT);

  const arms = board.arms;
  const dishes = new InstancedMesh(dish, keep(new MeshBasicMaterial({ color: '#030408', transparent: true, opacity: 0.72, depthWrite: false })), arms);
  const bands = new InstancedMesh(band, keep(new MeshBasicMaterial({ color: '#ffffff' })), arms);
  const padRings = new InstancedMesh(padRing, keep(new MeshBasicMaterial({ color: '#ffffff' })), arms * 4);
  const glow = keep(new MeshBasicMaterial({ color: '#ffffff', transparent: true, blending: AdditiveBlending, depthWrite: false }));
  const padFills = new InstancedMesh(padFill, glow, arms * 4);
  const white = new Color('#ffffff');

  board.yards.forEach((yard, arm) => {
    const mine = colorOf(arm);
    const on = taken(arm);
    const polygon = inset(yard.shape, -YARD_ROUNDING);
    // Every yard is equally dark, whatever its colour, so pieces stand out on it.
    const tint = mine.clone().getHSL({ h: 0, s: 0, l: 0 });
    const panel = new MeshStandardMaterial({
      color: new Color().setHSL(tint.h, on ? 0.75 : 0.2, on ? 0.085 : 0.05),
      metalness: 0.55,
      roughness: 0.4,
      emissive: mine,
      emissiveIntensity: on ? 0.045 : 0.01,
    });
    add(slab(roundedShape(polygon, 0.55), 0.06, 0.02, TILE_TOP, 6), panel);
    add(strip(polygon, 0.55, 0.09), new MeshBasicMaterial({ color: mine.clone().multiplyScalar(on ? 1.6 : 0.35) }), TILE_TOP + 0.004);

    place(dishes, arm, yard.center.x, TILE_TOP + 0.006, yard.center.y, 0, white);
    place(bands, arm, yard.center.x, TILE_TOP + 0.008, yard.center.y, 0, mine.clone().multiplyScalar(on ? 1.3 : 0.3));
    yard.slots.forEach((slot, i) => {
      place(padRings, arm * 4 + i, slot.x, YARD_TOP, slot.y, 0, mine.clone().multiplyScalar(on ? 1.4 : 0.3));
      place(padFills, arm * 4 + i, slot.x, YARD_TOP - 0.002, slot.y, 0, mine.clone().multiplyScalar(on ? 0.16 : 0.04));
    });
  });
  for (const mesh of [dishes, bands, padFills, padRings]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // ----- the centre: a low crystal, one face per arm --------------------------

  board.triangles.forEach((triangle, arm) => {
    const [, a, b] = triangle;
    const geometry = new BufferGeometry();
    const apex = [0, CORE_HEIGHT, 0];
    const pa = [a.x, 0.02, a.y];
    const pb = [b.x, 0.02, b.y];
    // Wind the face so that it looks up and outward.
    const ab = new Vector3(pa[0], pa[1] - CORE_HEIGHT, pa[2]).cross(new Vector3(pb[0], pb[1] - CORE_HEIGHT, pb[2]));
    const order = ab.y > 0 ? [apex, pa, pb] : [apex, pb, pa];
    geometry.setAttribute('position', new Float32BufferAttribute(order.flat(), 3));
    geometry.computeVertexNormals();
    const mine = colorOf(arm);
    const on = taken(arm);
    add(
      geometry,
      new MeshStandardMaterial({
        color: on ? mine : mine.clone().lerp(DARK, 0.75),
        emissive: mine,
        emissiveIntensity: on ? 0.3 : 0.02,
        metalness: 0.1,
        roughness: 0.45,
        flatShading: true,
      }),
    );
  });

  const homes = cells.map((cell, i) => ({ cell, i, fill: lit.indexOf(cell) })).filter(({ cell }) => cell.kind === 'home');
  const shade = new Color();

  return {
    group,
    rim,
    underglow,
    outline,
    setLocked(locked) {
      for (const { cell, i, fill } of homes) {
        const on = taken(cell.arm);
        const shut = Boolean(locked[cell.arm]);
        // The square itself is coloured too, and bright colours stay bright under the lamps.
        tiles.setColorAt(i, shade.copy(colorOf(cell.arm)).lerp(DARK, shut ? 0.93 : 0.6));
        outlines.setColorAt(i, shade.copy(colorOf(cell.arm)).multiplyScalar((on ? 1.5 : 0.35) * (shut ? 0.28 : 1)));
        fills.setColorAt(fill, shade.copy(colorOf(cell.arm)).multiplyScalar(0.5 * (on ? 1 : 0.16) * (shut ? 0.1 : 1)));
      }
      for (const mesh of [tiles, outlines, fills]) {
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      for (const thing of owned) thing.dispose();
      for (const mesh of [tiles, outlines, fills, glyphs, arrows, dishes, bands, padFills, padRings]) mesh.dispose();
    },
  };
}
