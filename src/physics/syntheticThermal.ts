import type { Project, ThermalImage } from '../types';
import { buildGeometry, pointInPolygon, pointInWindows } from '../physics/geometry';

/**
 * 合成一张“真实感”红外热像图（模拟无人机在最佳时段拍摄）：
 * 墙面温度渐变 + 空鼓暖斑（高斯衰减）+ 窗洞冷斑 + 传感器噪声 + 暗角，
 * 输出 PNG dataURL，可在导入页叠加到立面对齐。
 */
export function generateSyntheticThermal(project: Project, seed = 7): ThermalImage {
  const rng = mulberryLocal(seed);
  const geom = buildGeometry(project.facade);
  // 输出分辨率：宽 480，按立面比例
  const W = 480;
  const H = Math.round((W * geom.heightM) / geom.widthM);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);

  const tBase = 9.5;     // 健康墙基温（清晨最佳时段）
  const tRange = 4.0;    // 画面温度跨度
  const defects = project.defects;

  // 预生成空鼓暖斑参数
  const spots = defects.map((d) => {
    const cx = d.polygon.points.reduce((s, p) => s + p.x, 0) / d.polygon.points.length;
    const cy = d.polygon.points.reduce((s, p) => s + p.y, 0) / d.polygon.points.length;
    const radius = 0.25 + Math.sqrt(Math.max(0.05, d.gapMm * 0.06));
    const amp = 0.8 + d.gapMm * 0.18; // 空气层越厚温差越大
    return { poly: d.polygon, cx, cy, radius, amp };
  });

  const sx = geom.widthM / W;
  const sy = geom.heightM / H;
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const mx = (px + 0.5) * sx;
      const my = geom.heightM - (py + 0.5) * sy;
      let t = tBase;
      // 立面竖向微梯度（顶部略冷）
      t += -0.6 * (my / geom.heightM) + 0.25 * Math.sin(mx * 1.3 + my * 0.7);
      if (pointInWindows(mx, my, geom.windows)) {
        t -= 2.4 + rng() * 0.2; // 窗玻璃冷
      } else {
        for (const s of spots) {
          if (pointInPolygon(mx, my, s.poly)) {
            const d = Math.hypot(mx - s.cx, my - s.cy);
            t += s.amp * Math.exp(-(d * d) / (2 * s.radius * s.radius));
          }
        }
      }
      // 噪声 + 暗角
      const g = (rng() + rng() - 1) * 0.14;
      const vx = (px / W - 0.5), vy = (py / H - 0.5);
      const vignette = -0.35 * (vx * vx + vy * vy);
      t += g + vignette;

      // 映射到伪彩（简化 iron）
      const f = Math.max(0, Math.min(1, (t - (tBase - 2)) / tRange));
      const [r, gC, b] = ironColor(f);
      const o = (py * W + px) * 4;
      img.data[o] = r;
      img.data[o + 1] = gC;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 四角标记，模拟实拍画面
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 2;
  const m = 12;
  for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x + 14 * dx, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + 14 * dy);
    ctx.stroke();
  }

  const tMin = Math.round((tBase - 2) * 10) / 10;
  const tMax = Math.round((tBase - 2 + tRange) * 10) / 10;
  return {
    id: 'img_' + Date.now().toString(36),
    name: `无人机红外实拍_${project.name}_${project.weather.date}`,
    createdAt: Date.now(),
    dataUrl: canvas.toDataURL('image/png'),
    width: W,
    height: H,
    tMin,
    tMax,
    quad: [
      { x: 0, y: 0 },
      { x: geom.widthM, y: 0 },
      { x: geom.widthM, y: geom.heightM },
      { x: 0, y: geom.heightM }
    ],
    opacity: 0.7
  };
}

function ironColor(f: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0, [0, 0, 0]],
    [0.25, [70, 0, 90]],
    [0.5, [200, 30, 40]],
    [0.75, [235, 140, 20]],
    [1, [255, 255, 200]]
  ];
  let k = 0;
  while (k < stops.length - 2 && f > stops[k + 1][0]) k++;
  const [t0, c0] = stops[k];
  const [t1, c1] = stops[k + 1];
  const u = (f - t0) / (t1 - t0);
  return [
    Math.round(c0[0] + (c1[0] - c0[0]) * u),
    Math.round(c0[1] + (c1[1] - c0[1]) * u),
    Math.round(c0[2] + (c1[2] - c0[2]) * u)
  ];
}

function mulberryLocal(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
