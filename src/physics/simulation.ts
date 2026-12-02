import type {
  Defect, FacadeParams, Project, SimFrame, SimResult, WeatherParams
} from '../types';
import { MATERIALS, buildDefectLayers } from './materials';
import { rasterizeFacade } from './geometry';
import {
  ambientTemperature, facadeSolarFlux, outdoorConvection, skyTemperature
} from './solar';
import { linearizedRadCoeff, WallSolver, buildNetwork, type Forcing } from './heat';

/** 确定性随机数（mulberry32），保证仿真可复现 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashParams(p: FacadeParams, w: WeatherParams, defects: Defect[]): string {
  const s = JSON.stringify({ p, w, n: defects.length, g: defects.map((d) => [d.gapMm, d.polygon.points.length]) });
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

interface Variant {
  gapMm: number;            // 0 = 健康墙
  solver: WallSolver;
}

/**
 * 执行一天逐时外墙表面温度仿真
 * 方法：一维多层墙体非稳态导热（后向欧拉），外边界含对流/长波/太阳辐射，
 * 空鼓以空气层替换粘结层建模；先做 3 天 spin-up 达到周期稳态，再记录第 4 天。
 */
export function runSimulation(project: Project): SimResult {
  const { facade: fp, weather: wp, sim: sp, defects } = project;
  const material = MATERIALS[fp.finish];
  const t0 = (wp.ambientMax + wp.ambientMin) / 2;

  // 1. 网格与空鼓栅格化
  const { nx, ny, solid, defectOf, geom } = rasterizeFacade(fp, sp.dx, defects);
  const cellCount = nx * ny;

  // 2. 工况变体：健康 + 每种空气层厚度
  const gapSet = Array.from(new Set(defects.map((d) => d.gapMm))).sort((a, b) => a - b);
  const variants: Variant[] = [{ gapMm: 0, solver: new WallSolver(buildNetwork(material.layers), t0) }];
  for (const gap of gapSet) {
    variants.push({ gapMm: gap, solver: new WallSolver(buildNetwork(buildDefectLayers(material, gap)), t0) });
  }
  const variantByGap = new Map(variants.map((v, i) => [v.gapMm, i]));

  // 3. 时间推进
  const dtSec = sp.dtMin * 60;
  const stepsPerHour = 60 / sp.dtMin;
  const spinSteps = Math.round((sp.spinUpHours * 60) / sp.dtMin);
  const daySteps = Math.round((24 * 60) / sp.dtMin);
  const totalSteps = spinSteps + daySteps;
  const indoorT = 20;
  const hIn = 8.7;

  // 记录每个变体在第 4 天每个时间步的表面温度
  const surf: Float64Array[] = variants.map(() => new Float64Array(daySteps + 1));
  const solarCurve: number[] = [];
  const ambientCurve: number[] = [];

  const forcingAt = (hour: number): Forcing => {
    const tAir = ambientTemperature(wp, hour);
    const tSky = skyTemperature(tAir, wp.cloudCover);
    const hOut = outdoorConvection(wp.windSpeed);
    const hRad = linearizedRadCoeff(material.emissivity, tAir);
    const flux = facadeSolarFlux(wp, hour, fp.orientation);
    const qSolar = material.solarAbsorptivity * flux.total;
    return { tAir, tSky, hOut, hRad, qSolar, tIn: indoorT, hIn };
  };

  for (let step = 0; step <= totalSteps; step++) {
    const hour = (step % daySteps) / stepsPerHour;
    const f = forcingAt(hour);
    for (const v of variants) v.solver.step(dtSec, f);
    if (step >= spinSteps) {
      const k = step - spinSteps;
      variants.forEach((v, i) => { surf[i][k] = v.solver.surfaceTemp; });
      if (k < daySteps) {
        solarCurve.push(f.qSolar);
        ambientCurve.push(f.tAir);
      }
    }
  }

  // 4. 信号曲线（逐 dtMin）：空鼓格点相对健康基线的温差统计
  const defectCells: number[] = [];
  for (let idx = 0; idx < cellCount; idx++) {
    if (solid[idx] && defectOf[idx] >= 0) defectCells.push(idx);
  }
  const signalCurve: SimResult['signalCurve'] = [];
  for (let k = 0; k <= daySteps; k++) {
    const hour = k / stepsPerHour;
    const base = surf[0][k];
    let sum = 0;
    const vals: number[] = [];
    for (const idx of defectCells) {
      const vi = variantByGap.get(defects[defectOf[idx]].gapMm)!;
      const dT = surf[vi][k] - base;
      sum += Math.abs(dT);
      vals.push(Math.abs(dT));
    }
    vals.sort((a, b) => a - b);
    const p95 = vals.length ? vals[Math.floor(vals.length * 0.95)] ?? 0 : 0;
    signalCurve.push({
      hour,
      meanAbsDT: vals.length ? sum / vals.length : 0,
      p95AbsDT: p95,
      ambient: ambientCurve[Math.min(k, ambientCurve.length - 1)] ?? t0,
      solar: solarCurve[Math.min(k, solarCurve.length - 1)] ?? 0
    });
  }

  // 5. 最佳拍摄时段：滑动 60min 窗口，要求 p95|ΔT| 显著高于相机 NETD
  const winSteps = Math.max(1, Math.round(60 / sp.dtMin));
  let bestScore = -Infinity;
  let bestStart = 0;
  for (let k = 0; k + winSteps <= daySteps; k++) {
    let score = 0;
    for (let j = 0; j < winSteps; j++) score += signalCurve[k + j].p95AbsDT;
    score /= winSteps;
    // 直射日晒会造成方位伪差异，轻微扣分
    const solarPenalty = 0.15 * (signalCurve[k].solar / Math.max(1, material.solarAbsorptivity * 800));
    const net = score - solarPenalty;
    if (net > bestScore) { bestScore = net; bestStart = k; }
  }
  const startHour = bestStart / stepsPerHour;
  const endHour = (bestStart + winSteps) / stepsPerHour;
  const peakPoint = signalCurve.reduce((a, b) => (b.p95AbsDT > a.p95AbsDT ? b : a));
  const reason = peakPoint.hour < 7
    ? '日出前墙面整体冷却，空鼓空气层热阻大、内侧供冷受阻，空鼓处温度持续偏高，温差达峰且无日照干扰'
    : peakPoint.hour > 17
      ? '日落后墙面散热，空鼓区热量被空气层阻隔、降温滞后，温差达峰；避开了日照方位伪影'
      : '该时段空鼓与健康墙面温差处于全天高位，且直射辐射干扰较小';
  const bestWindow = {
    startHour: Math.round(startHour * 10) / 10,
    endHour: Math.round(endHour * 10) / 10,
    reason: bestScore < 0.5 ? `${reason}（注意：整体温差偏弱，建议提高相机温敏度）` : reason
  };

  // 6. 输出帧（每 60min 一帧），加入相机噪声
  const frameStep = Math.max(1, Math.round(60 / sp.dtMin));
  const rng = mulberry32(20261203);
  const frames: SimFrame[] = [];
  for (let k = 0; k <= daySteps; k += frameStep) {
    const hour = k / stepsPerHour;
    const temp = new Float32Array(cellCount);
    const dT = new Float32Array(cellCount);
    for (let idx = 0; idx < cellCount; idx++) {
      if (!solid[idx]) continue;
      const di = defectOf[idx];
      const vi = di >= 0 ? variantByGap.get(defects[di].gapMm)! : 0;
      const clean = surf[vi][k];
      // 高斯噪声（Box-Muller）
      const g = Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng());
      temp[idx] = clean + g * sp.cameraNoiseK;
      dT[idx] = clean - surf[0][k];
    }
    frames.push({ hour: Math.round(hour * 100) / 100, temp, dT });
  }

  // 7. 总体指标
  const healthyTemps: number[] = [];
  const defectTemps: number[] = [];
  const kMid = Math.floor(daySteps / 2);
  for (let idx = 0; idx < cellCount; idx++) {
    if (!solid[idx]) continue;
    (defectOf[idx] >= 0 ? defectTemps : healthyTemps).push(
      surf[defectOf[idx] >= 0 ? variantByGap.get(defects[defectOf[idx]].gapMm)! : 0][kMid]
    );
  }
  const rangeOf = (a: number[]): [number, number] => {
    let lo = Infinity, hi = -Infinity;
    for (const x of a) { if (x < lo) lo = x; if (x > hi) hi = x; }
    return [lo, hi];
  };

  return {
    id: 'sim_' + Date.now().toString(36),
    createdAt: Date.now(),
    paramsHash: hashParams(fp, wp, defects),
    widthM: geom.widthM,
    heightM: geom.heightM,
    nx, ny,
    dx: sp.dx,
    solidMask: solid,
    frames,
    signalCurve,
    bestWindow,
    metrics: {
      healthyMeanRange: rangeOf(healthyTemps),
      defectMeanRange: rangeOf(defectTemps),
      peakDeltaT: Math.round(peakPoint.p95AbsDT * 1000) / 1000,
      peakHour: Math.round(peakPoint.hour * 10) / 10
    }
  };
}
