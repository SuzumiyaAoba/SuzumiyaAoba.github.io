import {
  Color,
  DataTexture,
  Group,
  Mesh,
  NearestFilter,
  PlaneGeometry,
  RedFormat,
  ShaderMaterial,
  Vector3,
} from "three";
import { arrowSegments, palette, segments } from "./kit";
import type { DemoContext } from "./types";

/** 矢印を描く間隔（マス）と、1 m/s の矢印の長さ。 */
const ARROW_EVERY = 2;
const ARROW_LENGTH = 0.045;
const FRONT = new Vector3(0, 0, 1);

type GridSample = { filled: boolean; vx: number; vy: number };

/**
 * 計算に使う格子を、水槽の手前の面に重ねて描く。
 * 中身のあるマスを塗り、格子の速度を矢印で示す。
 */
export function gridOverlay(
  context: DemoContext,
  options: {
    /** 格子の左下の位置。 */
    origin: Vector3;
    cellsX: number;
    cellsY: number;
    cell: number;
    /** マス (i, j) に中身があるかと、そこの速度を書き込む。 */
    sample: (i: number, j: number, out: GridSample) => void;
  }
) {
  const { origin, cellsX, cellsY, cell } = options;
  const width = cellsX * cell;
  const height = cellsY * cell;
  const filled = new Uint8Array(cellsX * cellsY);
  const texture = context.track(
    new DataTexture(filled, cellsX, cellsY, RedFormat)
  );
  texture.magFilter = NearestFilter;
  const board = new Mesh(
    new PlaneGeometry(width, height),
    new ShaderMaterial({
      uniforms: {
        uFilled: { value: texture },
        uCells: { value: [cellsX, cellsY] },
        uColor: { value: new Color(palette.sky) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform sampler2D uFilled;
        uniform vec2 uCells;
        uniform vec3 uColor;
        void main() {
          vec2 cell = vUv * uCells;
          vec2 edge = 0.5 - abs(fract(cell) - 0.5);
          vec2 width = fwidth(cell);
          float line = 1.0 - min(
            smoothstep(0.0, width.x * 1.3, edge.x),
            smoothstep(0.0, width.y * 1.3, edge.y)
          );
          float filled = step(0.5, texture2D(uFilled, vUv).r);
          gl_FragColor = vec4(uColor, filled * 0.28 + line * mix(0.1, 0.35, filled));
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );
  board.position.set(width / 2, height / 2, 0);
  board.renderOrder = 3;
  const arrows = segments([], palette.amber, { width: 1.6 });
  arrows.renderOrder = 4;
  const group = new Group();
  group.position.copy(origin);
  group.add(board, arrows);
  context.scene.add(group);

  const center = new Vector3();
  const velocity = new Vector3();
  const sample: GridSample = { filled: false, vx: 0, vy: 0 };
  return (visible: boolean) => {
    group.visible = visible;
    if (!visible) {
      return;
    }
    const points: Vector3[] = [];
    for (let j = 0; j < cellsY; j++) {
      for (let i = 0; i < cellsX; i++) {
        options.sample(i, j, sample);
        filled[j * cellsX + i] = sample.filled ? 255 : 0;
        if (!sample.filled || i % ARROW_EVERY !== 0 || j % ARROW_EVERY !== 0) {
          continue;
        }
        center.set((i + 0.5) * cell, (j + 0.5) * cell, 0.005);
        velocity.set(sample.vx, sample.vy, 0).multiplyScalar(ARROW_LENGTH);
        points.push(...arrowSegments(center, velocity, FRONT));
      }
    }
    arrows.setPoints(points);
    texture.needsUpdate = true;
  };
}
