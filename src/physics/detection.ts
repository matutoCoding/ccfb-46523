import type {
  Defect, Detection, DetectionValidation, Polygon, Project, SimResult
} from '../types';
import { pointInPolygon } from './geometry';

/* ------------------------------------------------------------------ */
/* 积分图与盒式滤波                                                     */
/* ------------------------------------------------------------------ */

interface Integral {
  sum: Float64Array;
  cnt: Float64Array;
  nx: number;
}

/** 二维积分图（带窗洞掩膜，窗洞不计入） */
function buildIntegral(values: Float32Array, solid: Uint8Array, nx: number, ny: number): Integral {
  const W = nx + 1;
  const sum = new Float64Array(W * (ny + 1));
  const cnt = new Float64Array(W * (ny + 1));
  for (let j = 1; j <= ny; j++) {
    let rowS = 0, rowC = 0;
    for (let i = 1; i <= nx; i++) {
      const idx = (j - 1) * nx + (i - 1);
      if (solid[idx]) { rowS += values[idx]; rowC += 1; }
      sum[j * W + i] = sum[(j - 1) * W + i] + rowS;
      cnt[j * W + i] = cnt[(j - 1) * W + i] + rowC;
    }
  }
  return { sum, cnt, nx: W };
}

function rectQuery(ii: Integral, i0: number, j0: number, i1: number, j1: number) {
  const W = ii.nx;
  const s = ii.sum[j1 * W + i1] - ii.sum[j0 * W + i1] - ii.sum[j1 * W + i0] + ii.sum[j0 * W + i0];
  const c = ii.cnt[j1 * W + i1] - ii.cnt[j0 * W + i1] - ii.cnt[j1 * W + i0] + ii.cnt[j0 * W + i0];
  return { s, c };
}

/**
 * 局部稳健背景（迭代修剪均值，三遍积分图）：
 * 第一遍盒式均值作为初始背景；随后反复"剔除偏差超 0.4K 的像素 → 重算均值"，
 * 直到剔除集合稳定（最多 4 轮）。迭代过程使背景逐步脱离空鼓像素污染，
 * 对强/弱温差缺陷都能自适应收敛。
 */
function robustLocalStats(
  temp: Float32Array, solid: Uint8Array, nx: number, ny: number, radiusCells: number
): { bg: Float32Array } {
  const r = Math.max(2, Math.round(radiusCells));
  const ii0 = buildIntegral(temp, solid, nx, ny);
  const bg = new Float32Array(nx * ny);
  const rect = (i: number, j: number, mask: Uint8Array, ii: Integral) =>
    rectQuery(
      ii,
      Math.max(0, i - r), Math.max(0, j - r),
      Math.min(nx, i + r + 1), Math.min(ny, j + r + 1)
    );
  // 初始背景
  for (let idx = 0; idx < bg.length; idx++) {
    if (solid[idx]) {
      const i = idx % nx, j = Math.floor(idx / nx);
      const q = rect(i, j, solid, ii0);
      bg[idx] = q.c ? q.s / q.c : temp[idx];
    }
  }
  const TRIM = 0.4;
  let member = new Uint8Array(solid);
  for (let iter = 0; iter < 4; iter++) {
    const ii = buildIntegral(temp, member, nx, ny);
    const next = new Uint8Array(solid.length);
    let changed = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const idx = j * nx + i;
        if (!solid[idx]) continue;
        const q = rect(i, j, member, ii);
        const mu = q.c ? q.s / q.c : bg[idx];
        bg[idx] = mu;
        if (Math.abs(temp[idx] - mu) <= TRIM) next[idx] = 1;
        if (next[idx] !== member[idx]) changed++;
      }
    }
    member = next;
    if (changed === 0) break;
  }
  return { bg };
}

/* ------------------------------------------------------------------ */
/* 连通域（两遍并查集）                                                 */
/* ------------------------------------------------------------------ */

/** 剔除无任何 8 邻域同伴的孤立像素（噪点） */
function removeSpeckles(mask: Uint8Array, solid: Uint8Array, nx: number, ny: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      if (!mask[idx]) continue;
      let nb = 0;
      for (let dj = -1; dj <= 1 && nb === 0; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!dj && !di) continue;
          const ii = i + di, jj = j + dj;
          if (ii < 0 || ii >= nx || jj < 0 || jj >= ny) continue;
          if (mask[jj * nx + ii]) { nb++; break; }
        }
      }
      out[idx] = nb > 0 ? 1 : 0;
    }
  }
  void solid;
  return out;
}

function labelComponents(mask: Uint8Array, nx: number, ny: number) {
  const labels = new Int32Array(nx * ny).fill(-1);
  const parent: number[] = [];
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  let count = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      if (!mask[idx]) continue;
      const nb: number[] = [];
      if (j > 0) {
        const up = labels[idx - nx];
        if (up >= 0) nb.push(up);
        if (i > 0 && labels[idx - nx - 1] >= 0) nb.push(labels[idx - nx - 1]);
        if (i < nx - 1 && labels[idx - nx + 1] >= 0) nb.push(labels[idx - nx + 1]);
      }
      if (i > 0 && labels[idx - 1] >= 0) nb.push(labels[idx - 1]);
      if (nb.length === 0) {
        parent.push(count);
        labels[idx] = count++;
      } else {
        const root = Math.min(...nb.map(find));
        labels[idx] = root;
        nb.forEach((l) => union(l, root));
      }
    }
  }
  const remap = new Map<number, number>();
  const compCells: number[][] = [];
  for (let id = 0; id < count; id++) {
    const r = find(id);
    if (!remap.has(r)) remap.set(r, compCells.push([]) - 1);
  }
  for (let idx = 0; idx < labels.length; idx++) {
    if (labels[idx] < 0) continue;
    const m = remap.get(find(labels[idx]))!;
    labels[idx] = m;
    compCells[m].push(idx);
  }
  return { labels, compCells };
}

/* ------------------------------------------------------------------ */
/* 轮廓提取：沿组件外边界格点（右手法则绕边），输出像素坐标闭合环        */
/* ------------------------------------------------------------------ */

/**
 * 对二值组件提取外轮廓：取所有"至少有一个 4 邻域为空"的格点，
 * 按格点中心走"边界边"拼成有序环。做法：收集边界格点后用最近邻贪心串环，
 * 再用 RDP 简化。对近圆/椭圆空鼓区域足够稳健。
 */
function componentContour(cells: number[], nx: number, ny: number, dx: number): Polygon {
  const set = new Set(cells);
  const boundary: { i: number; j: number }[] = [];
  for (const idx of cells) {
    const j = Math.floor(idx / nx), i = idx % nx;
    const l = i > 0 && set.has(idx - 1);
    const r = i < nx - 1 && set.has(idx + 1);
    const u = j > 0 && set.has(idx - nx);
    const d = j < ny - 1 && set.has(idx + nx);
    if (!(l && r && u && d)) boundary.push({ i, j });
  }

  if (boundary.length <= 2) {
    return { points: boundary.map((p) => ({ x: (p.i + 0.5) * dx, y: (p.j + 0.5) * dx })) };
  }

  // 贪心最近邻串环（边界点天然在单像素环上，最近邻不会跳点）
  const used = new Array(boundary.length).fill(false);
  const order: { i: number; j: number }[] = [boundary[0]];
  used[0] = true;
  let cur = 0;
  for (let k = 1; k < boundary.length; k++) {
    let best = -1, bestD = Infinity;
    const a = boundary[cur];
    for (let q = 0; q < boundary.length; q++) {
      if (used[q]) continue;
      const b = boundary[q];
      const d = (a.i - b.i) ** 2 + (a.j - b.j) ** 2;
      if (d < bestD) { bestD = d; best = q; }
    }
    if (best < 0) break;
    used[best] = true;
    order.push(boundary[best]);
    cur = best;
  }

  const simplified = rdp(order, 1.1);
  return {
    points: simplified.map((p) => ({
      x: Math.round((p.i + 0.5) * dx * 1000) / 1000,
      y: Math.round((p.j + 0.5) * dx * 1000) / 1000
    }))
  };
}

/** Ramer–Douglas–Peucker（网格坐标，eps 单位为格） */
function rdp(points: { i: number; j: number }[], eps: number): { i: number; j: number }[] {
  if (points.length < 3) return points;
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    const a = points[lo], b = points[hi];
    const dx = b.i - a.i, dy = b.j - a.j;
    const len = Math.hypot(dx, dy) || 1e-9;
    let maxD = -1, maxIdx = -1;
    for (let k = lo + 1; k < hi; k++) {
      const p = points[k];
      const d = Math.abs(dy * p.i - dx * p.j + b.i * a.j - b.j * a.i) / len;
      if (d > maxD) { maxD = d; maxIdx = k; }
    }
    if (maxD > eps) {
      keep[maxIdx] = true;
      stack.push([lo, maxIdx], [maxIdx, hi]);
    }
  }
  return points.filter((_, k) => keep[k]);
}

/* ------------------------------------------------------------------ */
/* 主检测流程                                                           */
/* ------------------------------------------------------------------ */

export interface DetectOptions {
  thresholdK: number;
  minAreaM2: number;
}

/**
 * 自动判读管线：
 * 1) 推荐窗口内最多 3 帧时间平均，抑制相机 NETD 噪声；
 * 2) 迭代修剪均值（0.5m 窗，离群剔除 0.4K，最多 4 轮）估计局部背景；
 * 3) 温差判据 = max(用户阈值, 6×MAD 噪声地板)，冷/热异常均检出；
 * 4) 剔除孤立单像素噪点，8 邻域连通域 + 面积过滤 + 轮廓 RDP 简化；
 * 5) 输出候选区域及温差统计。
 */
export function detectDefects(result: SimResult, opts: DetectOptions): Detection[] {
  const { nx, ny, dx, solidMask: solid, frames } = result;
  // 取推荐拍摄窗口内最多 3 帧做时间平均，抑制相机噪声
  const winFrames = frames.filter(
    (f) => f.hour >= result.bestWindow.startHour - 0.25 && f.hour <= result.bestWindow.endHour + 0.25
  );
  const picked = winFrames.slice(0, 3);
  const avgTemp = new Float32Array(nx * ny);
  for (const f of picked) for (let k = 0; k < avgTemp.length; k++) avgTemp[k] += f.temp[k];
  for (let k = 0; k < avgTemp.length; k++) avgTemp[k] /= picked.length;
  const frame = { ...picked[0], temp: avgTemp };

  // 全帧稳健噪声地板：基于偏差场的中位绝对偏差（MAD），不受空鼓离群点影响
  const radiusCells = Math.max(4, 0.5 / dx);
  const { bg } = robustLocalStats(frame.temp, solid, nx, ny, radiusCells);
  const dev = new Float32Array(nx * ny);
  const solidDevs: number[] = [];
  for (let idx = 0; idx < dev.length; idx++) {
    if (!solid[idx]) continue;
    dev[idx] = frame.temp[idx] - bg[idx];
    solidDevs.push(dev[idx]);
  }
  solidDevs.sort((a, b) => a - b);
  const median = solidDevs[Math.floor(solidDevs.length / 2)];
  const mad = solidDevs.reduce((s, x) => s + Math.abs(x - median), 0) / solidDevs.length;
  // 判据：绝对阈值 与 6 倍 MAD 噪声地板 取大（MAD 正态换算系数 1.4826）
  const noiseFloor = 6 * 1.4826 * mad;
  const thr = Math.max(opts.thresholdK, noiseFloor);

  let mask = new Uint8Array(nx * ny);
  for (let idx = 0; idx < dev.length; idx++) {
    if (solid[idx] && Math.abs(dev[idx]) >= thr) mask[idx] = 1;
  }
  // 仅剔除孤立单像素噪点（3 帧平均 + MAD 判据后残余噪声很少，不做完整腐蚀以免吞掉微型空鼓）
  mask = removeSpeckles(mask, solid, nx, ny);

  const { compCells } = labelComponents(mask, nx, ny);
  const minCells = Math.ceil(opts.minAreaM2 / (dx * dx));

  const detections: Detection[] = [];
  for (const cells of compCells) {
    if (cells.length < minCells) continue;
    let sum = 0, maxAbs = 0;
    for (const idx of cells) {
      sum += dev[idx];
      if (Math.abs(dev[idx]) > maxAbs) maxAbs = Math.abs(dev[idx]);
    }
    const meanAbs = Math.abs(sum / cells.length);
    const poly = componentContour(cells, nx, ny, dx);
    const confidence = Math.min(
      0.99,
      0.35 + 0.45 * Math.min(1, meanAbs / 1.2) + 0.2 * Math.min(1, cells.length * dx * dx)
    );
    detections.push({
      id: 'det_' + detections.length + '_' + Math.floor(performance.now()).toString(36),
      polygon: poly,
      meanDT: Math.round(meanAbs * 1000) / 1000,
      maxDT: Math.round(maxAbs * 1000) / 1000,
      areaM2: Math.round(cells.length * dx * dx * 1000) / 1000,
      confidence: Math.round(confidence * 100) / 100,
      status: 'candidate'
    });
  }
  return detections;
}

/* ------------------------------------------------------------------ */
/* 真值验证：栅格 IoU 贪心匹配                                          */
/* ------------------------------------------------------------------ */

function rasterizePoly(poly: Polygon, solid: Uint8Array, nx: number, ny: number, dx: number): Uint8Array {
  const mask = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const y = (j + 0.5) * dx;
    for (let i = 0; i < nx; i++) {
      const idx = j * nx + i;
      if (solid[idx] && pointInPolygon((i + 0.5) * dx, y, poly)) mask[idx] = 1;
    }
  }
  return mask;
}

export function validateDetections(
  detections: Detection[],
  defects: Defect[],
  result: SimResult
): DetectionValidation {
  const { nx, ny, dx, solidMask: solid } = result;
  const truthMasks = defects.map((d) => rasterizePoly(d.polygon, solid, nx, ny, dx));
  const detMasks = detections.map((d) => rasterizePoly(d.polygon, solid, nx, ny, dx));

  const pairs: { ti: number; di: number; iou: number }[] = [];
  const centroid = (poly: Polygon) => ({
    x: poly.points.reduce((s, p) => s + p.x, 0) / poly.points.length,
    y: poly.points.reduce((s, p) => s + p.y, 0) / poly.points.length
  });
  const truthC = defects.map((d) => centroid(d.polygon));
  const detC = detections.map((d) => centroid(d.polygon));
  for (let ti = 0; ti < defects.length; ti++) {
    for (let di = 0; di < detections.length; di++) {
      let inter = 0, union = 0;
      const tm = truthMasks[ti], dm = detMasks[di];
      for (let k = 0; k < tm.length; k++) {
        if (tm[k] || dm[k]) union++;
        if (tm[k] && dm[k]) inter++;
      }
      let iou = union > 0 ? inter / union : 0;
      // 回退判据：检测质心落入真值，或两质心距离 <0.4m（微型空鼓轮廓偏移容忍）
      if (iou < 0.15) {
        const dist = Math.hypot(truthC[ti].x - detC[di].x, truthC[ti].y - detC[di].y);
        if ((pointInPolygon(detC[di].x, detC[di].y, defects[ti].polygon) || dist < 0.4) && dist < 0.6) {
          iou = Math.max(iou, 0.1);
        }
      }
      if (iou >= 0.1) pairs.push({ ti, di, iou });
    }
  }
  pairs.sort((a, b) => b.iou - a.iou);
  const usedTruth = new Set<number>();
  const usedDet = new Set<number>();
  const matched: Record<string, string> = {};
  for (const pair of pairs) {
    if (usedTruth.has(pair.ti) || usedDet.has(pair.di)) continue;
    usedTruth.add(pair.ti);
    usedDet.add(pair.di);
    matched[defects[pair.ti].id] = detections[pair.di].id;
    detections[pair.di].matchedDefectId = defects[pair.ti].id;
    detections[pair.di].status = 'confirmed';
  }

  const missed = defects.length - usedTruth.size;
  let falseArea = 0, totalArea = 0;
  for (let di = 0; di < detections.length; di++) {
    totalArea += detections[di].areaM2;
    if (!usedDet.has(di) && detections[di].status !== 'confirmed') falseArea += detections[di].areaM2;
  }
  return {
    groundTruthCount: defects.length,
    detectedCount: detections.length,
    confirmedCount: detections.filter((d) => d.status === 'confirmed').length,
    falseRejectCount: missed,
    missRate: defects.length ? missed / defects.length : 0,
    falseAlarmRate: totalArea ? falseArea / totalArea : 0,
    matched
  };
}

/** 人工修正后的重新验证 */
export function revalidate(project: Project): DetectionValidation | undefined {
  const { interpretation, simResult, defects } = project;
  if (!interpretation || !simResult) return undefined;
  return validateDetections(interpretation.detections.map((d) => ({ ...d })), defects, simResult);
}
