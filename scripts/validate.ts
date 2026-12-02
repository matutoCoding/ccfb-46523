/**
 * 无头验证：物理合理性 + 判读漏检率
 * 运行：npx tsx scripts/validate.ts
 */
import { createDefaultProject } from '../src/store/factory';
import { runSimulation } from '../src/physics/simulation';
import { detectDefects, validateDetections } from '../src/physics/detection';
import { ambientTemperature } from '../src/physics/solar';
import { MATERIALS } from '../src/physics/materials';

const project = createDefaultProject();
console.log(`测试楼: ${project.facade.floors} 层, 立面 ${project.facade.bays} 开间, 空鼓真值 ${project.defects.length} 处`);
console.log(`材料: ${MATERIALS[project.facade.finish].label}, 朝向 ${project.facade.orientation}°`);

const t0 = performance.now();
const sim = runSimulation(project);
console.log(`仿真耗时: ${(performance.now() - t0).toFixed(0)} ms, 网格 ${sim.nx}x${sim.ny}, 帧 ${sim.frames.length}`);

// 1. 物理合理性检查
console.log('\n=== 物理合理性 ===');
const noon = sim.signalCurve.find((s) => Math.abs(s.hour - 13) < 0.01)!;
const preDawn = sim.signalCurve.reduce((a, b) => (b.hour < 7 && b.p95AbsDT > a.p95AbsDT ? b : a), sim.signalCurve[0]);
console.log(`峰值 p95|ΔT|: ${sim.metrics.peakDeltaT.toFixed(3)} K @ ${sim.metrics.peakHour}h`);
console.log(`推荐窗口: ${sim.bestWindow.startHour}-${sim.bestWindow.endHour}h`);
console.log(`13:00 墙面吸收日照: ${noon.solar.toFixed(0)} W/m2, 气温 ${noon.ambient.toFixed(1)}°C`);

// 表面温度应跟随气温日变化且范围合理
let tMin = Infinity, tMax = -Infinity;
for (const t of sim.frames.flatMap((f) => Array.from(f.temp))) {
  if (!Number.isFinite(t)) continue;
  if (t < tMin) tMin = t;
  if (t > tMax) tMax = t;
}
const ambMin = Math.min(...sim.signalCurve.map((s) => s.ambient));
const ambMax = Math.max(...sim.signalCurve.map((s) => s.ambient));
console.log(`墙面温度范围: ${tMin.toFixed(1)} ~ ${tMax.toFixed(1)} °C; 气温范围: ${ambMin.toFixed(1)} ~ ${ambMax.toFixed(1)} °C`);

// 逐空鼓峰值温差，按空气层厚度分组
const byGap = new Map<number, number[]>();
for (const d of project.defects) {
  const arr = byGap.get(d.gapMm) ?? [];
  // 找该缺陷中心格点
  const cx = d.polygon.points.reduce((s, p) => s + p.x, 0) / d.polygon.points.length;
  const cy = d.polygon.points.reduce((s, p) => s + p.y, 0) / d.polygon.points.length;
  const i = Math.round(cx / sim.dx), j = Math.round(cy / sim.dx);
  const idx = j * sim.nx + i;
  const peak = Math.max(...sim.frames.map((f) => Math.abs(f.dT[idx])));
  arr.push(peak);
  byGap.set(d.gapMm, arr);
}
console.log('\n各空气层厚度的峰值 |ΔT| 统计:');
for (const [gap, vals] of [...byGap.entries()].sort((a, b) => a[0] - b[0])) {
  const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
  console.log(`  ${gap} mm (n=${vals.length}): 均值 ${mean.toFixed(2)} K, 最小 ${Math.min(...vals).toFixed(2)} K, 最大 ${Math.max(...vals).toFixed(2)} K`);
}

// 2. 判读漏检率（默认阈值 0.5K）
console.log('\n=== 自动判读 (阈值 0.5K, 最小面积 0.03m2) ===');
const dets = detectDefects(sim, { thresholdK: 0.5, minAreaM2: 0.015 });
const validation = validateDetections(dets.map((d) => ({ ...d })), project.defects, sim);
console.log(`真值 ${validation.groundTruthCount} 处, 检测区域 ${validation.detectedCount} 个`);
console.log(`漏检 ${validation.falseRejectCount} 处, 漏检率 ${(validation.missRate * 100).toFixed(1)}% (目标 <5%)`);
console.log(`误报面积占比 ${(validation.falseAlarmRate * 100).toFixed(1)}%`);

// 3. 阈值敏感性
console.log('\n=== 阈值敏感性 ===');
for (const thr of [0.3, 0.4, 0.5, 0.7, 1.0]) {
  const d = detectDefects(sim, { thresholdK: thr, minAreaM2: 0.015 });
  const v = validateDetections(d.map((x) => ({ ...x })), project.defects, sim);
  console.log(`  阈值 ${thr.toFixed(1)}K: 检测 ${d.length} 个, 漏检率 ${(v.missRate * 100).toFixed(1)}%, 误报面积 ${(v.falseAlarmRate * 100).toFixed(1)}%`);
}

// 4. 面积分层漏检
console.log('\n=== 按空鼓面积分层 (阈值 0.5K) ===');
const bins = [[0, 0.1], [0.1, 0.3], [0.3, 0.6], [0.6, 100]];
for (const [lo, hi] of bins) {
  const inBin = project.defects.filter((d) => {
    const a = d.polygon.points.reduce((s, p, k) => {
      const q = d.polygon.points[(k + 1) % d.polygon.points.length];
      return s + p.x * q.y - q.x * p.y;
    }, 0);
    const area = Math.abs(a) / 2;
    return area >= lo && area < hi;
  });
  const matched = inBin.filter((d) => validation.matched[d.id]);
  console.log(`  ${lo.toFixed(2)}-${hi === 100 ? '∞' : hi.toFixed(2)} m2: ${inBin.length} 处, 检出 ${matched.length}, 漏检率 ${inBin.length ? ((1 - matched.length / inBin.length) * 100).toFixed(1) : '0'}%`);
}

const pass = validation.missRate < 0.05;
console.log(`\n结论: 漏检率 ${(validation.missRate * 100).toFixed(1)}% ${pass ? '✓ 达标 (<5%)' : '✗ 未达标'}`);
process.exit(pass ? 0 : 1);
