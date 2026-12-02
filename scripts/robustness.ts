/**
 * 多随机种子稳健性验证：不同空鼓布局/朝向/材料/气象组合下的漏检率
 * 运行：npx tsx scripts/robustness.ts
 */
import { createDefaultProject, DEFAULT_FACADE, DEFAULT_WEATHER, DEFAULT_SIM } from '../src/store/factory';
import { runSimulation } from '../src/physics/simulation';
import { detectDefects, validateDetections } from '../src/physics/detection';
import { randomDefects } from '../src/physics/geometry';
import { mulberry32 } from '../src/physics/simulation';
import type { FacadeParams, WeatherParams, FinishId, Orientation } from '../src/types';

interface Case {
  name: string;
  finish: FinishId;
  orientation: Orientation;
  weather: Partial<WeatherParams>;
  seed: number;
  count: number;
}

const cases: Case[] = [];
for (const seed of [1, 7, 42, 99, 2026]) {
  cases.push({ name: `陶瓷南立面 seed${seed}`, finish: 'ceramic', orientation: 180, weather: {}, seed, count: 24 });
}
cases.push(
  { name: '陶瓷东立面', finish: 'ceramic', orientation: 90, weather: {}, seed: 11, count: 20 },
  { name: '陶瓷西立面', finish: 'ceramic', orientation: 270, weather: {}, seed: 22, count: 20 },
  { name: '涂料南立面(温差小)', finish: 'coating', orientation: 180, weather: {}, seed: 33, count: 20 },
  { name: '马赛克南立面', finish: 'mosaic', orientation: 180, weather: {}, seed: 44, count: 20 },
  { name: '多云天气(直射削弱)', finish: 'ceramic', orientation: 180, weather: { cloudCover: 0.6 }, seed: 55, count: 20 },
  { name: '大风天(对流增强)', finish: 'ceramic', orientation: 180, weather: { windSpeed: 6 }, seed: 66, count: 20 },
  { name: '冬季低温大温差', finish: 'ceramic', orientation: 180, weather: { ambientMax: 8, ambientMin: -2, date: '2026-01-15' }, seed: 77, count: 20 }
);

let allPass = true;
console.log('case'.padEnd(28), '真值', '检测', '漏检率', '误报面积', '峰值ΔT');
for (const c of cases) {
  const project = createDefaultProject();
  const facade: FacadeParams = { ...DEFAULT_FACADE, finish: c.finish, orientation: c.orientation };
  project.facade = facade;
  project.weather = { ...DEFAULT_WEATHER, ...c.weather };
  project.sim = { ...DEFAULT_SIM };
  project.defects = randomDefects(facade, c.count, mulberry32(c.seed), []);
  const sim = runSimulation(project);
  const dets = detectDefects(sim, { thresholdK: 0.3, minAreaM2: 0.015 });
  const v = validateDetections(dets.map((d) => ({ ...d })), project.defects, sim);
  const pass = v.missRate < 0.05;
  if (!pass) allPass = false;
  console.log(
    (pass ? '✓ ' : '✗ ') + c.name.padEnd(26),
    String(v.groundTruthCount).padStart(3),
    String(v.detectedCount).padStart(4),
    (v.missRate * 100).toFixed(1).padStart(5) + '%',
    (v.falseAlarmRate * 100).toFixed(1).padStart(6) + '%',
    sim.metrics.peakDeltaT.toFixed(2).padStart(6) + 'K'
  );
}
console.log(allPass ? '\n全部场景漏检率 < 5% ✓' : '\n存在未达标场景 ✗');
process.exit(allPass ? 0 : 1);
