import type { Defect, FacadeParams, Polygon } from '../types';

export interface FacadeGeometry {
  widthM: number;
  heightM: number;
  windows: { x0: number; y0: number; x1: number; y1: number }[];
}

export function facadeSize(p: FacadeParams): { widthM: number; heightM: number } {
  return {
    widthM: p.marginX * 2 + p.bays * p.bayWidth,
    heightM: p.marginBottom + p.floors * p.floorHeight + p.marginTop
  };
}

/** 生成全部窗洞矩形（米制坐标，原点左下） */
export function buildWindows(p: FacadeParams): FacadeGeometry['windows'] {
  const { widthM, heightM } = facadeSize(p);
  const windows = [];
  for (let f = 0; f < p.floors; f++) {
    const floorBase = p.marginBottom + f * p.floorHeight;
    const y0 = floorBase + p.windowSill;
    const y1 = y0 + p.windowH;
    for (let b = 0; b < p.bays; b++) {
      const bayX0 = p.marginX + b * p.bayWidth;
      const x0 = bayX0 + (p.bayWidth - p.windowW) / 2;
      windows.push({ x0, y0, x1: x0 + p.windowW, y1 });
    }
  }
  return windows.filter((w) => w.x1 < widthM && w.y1 < heightM);
}

export function buildGeometry(p: FacadeParams): FacadeGeometry {
  return { ...facadeSize(p), windows: buildWindows(p) };
}

/** 点是否在窗洞内 */
export function pointInWindows(x: number, y: number, windows: FacadeGeometry['windows']): boolean {
  for (const w of windows) {
    if (x >= w.x0 && x <= w.x1 && y >= w.y0 && y <= w.y1) return true;
  }
  return false;
}

/** 射线法判断点在多边形内 */
export function pointInPolygon(x: number, y: number, poly: Polygon): boolean {
  const pts = poly.points;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly: Polygon): number {
  const pts = poly.points;
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  }
  return Math.abs(a) / 2;
}

/** 在给定网格上生成墙体掩膜（1=墙 0=窗洞），并标记每个墙格点所属空鼓 id（-1=健康） */
export function rasterizeFacade(
  p: FacadeParams,
  dx: number,
  defects: Defect[]
): { nx: number; ny: number; solid: Uint8Array; defectOf: Int32Array; geom: FacadeGeometry } {
  const geom = buildGeometry(p);
  const nx = Math.round(geom.widthM / dx) + 1;
  const ny = Math.round(geom.heightM / dx) + 1;
  const solid = new Uint8Array(nx * ny);
  const defectOf = new Int32Array(nx * ny).fill(-1);
  for (let j = 0; j < ny; j++) {
    const y = j * dx;
    for (let i = 0; i < nx; i++) {
      const x = i * dx;
      const idx = j * nx + i;
      if (pointInWindows(x, y, geom.windows)) continue;
      solid[idx] = 1;
      for (let d = 0; d < defects.length; d++) {
        if (pointInPolygon(x, y, defects[d].polygon)) {
          defectOf[idx] = d;
          break;
        }
      }
    }
  }
  return { nx, ny, solid, defectOf, geom };
}

/** 随机生成不与窗洞/边界/已有空鼓重叠的多边形空鼓 */
export function randomDefects(
  p: FacadeParams,
  count: number,
  rng: () => number,
  existing: Defect[]
): Defect[] {
  const geom = buildGeometry(p);
  const out: Defect[] = [];
  let guard = 0;
  const gapOpts = [2, 4, 6, 10];
  while (out.length < count && guard < count * 200) {
    guard++;
    const cx = 0.5 + rng() * (geom.widthM - 1);
    const cy = 0.5 + rng() * (geom.heightM - 1);
    if (pointInWindows(cx, cy, geom.windows)) continue;
    // 0.05 ~ 1.2 m² 的近似圆/椭圆空鼓
    const area = 0.05 + rng() * 1.15;
    const rx = Math.sqrt(area / Math.PI) * (0.8 + rng() * 0.6);
    const ry = area / (Math.PI * rx);
    const n = 8 + Math.floor(rng() * 6);
    const points: { x: number; y: number }[] = [];
    for (let k = 0; k < n; k++) {
      const ang = (k / n) * Math.PI * 2;
      const wobble = 0.82 + rng() * 0.36;
      points.push({ x: cx + Math.cos(ang) * rx * wobble, y: cy + Math.sin(ang) * ry * wobble });
    }
    const poly: Polygon = { points };
    // 边界检查
    if (points.some((pt) => pt.x < 0.05 || pt.x > geom.widthM - 0.05 || pt.y < 0.05 || pt.y > geom.heightM - 0.05)) continue;
    // 与窗洞检查（采样中心点法 + 顶点）
    if (points.some((pt) => pointInWindows(pt.x, pt.y, geom.windows))) continue;
    // 与既有空鼓重叠检查
    const all = [...existing, ...out];
    if (all.some((d) => points.some((pt) => pointInPolygon(pt.x, pt.y, d.polygon)))) continue;
    out.push({
      id: 'def_' + Math.floor(rng() * 1e9).toString(36) + out.length,
      polygon: poly,
      gapMm: gapOpts[Math.floor(rng() * gapOpts.length)],
      createdAt: Date.now(),
      source: 'random'
    });
  }
  return out;
}
