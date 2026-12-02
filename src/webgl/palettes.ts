/** 伪彩调色板 LUT（256 级 RGB） */
export interface Palette {
  id: string;
  label: string;
  /** 0..255 三通道 */
  lut: Uint8Array;
  diverging?: boolean; // 温差模式使用的双向调色板
}

function ramp(stops: [number, [number, number, number]][]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const [t0, c0] = stops[k];
    const [t1, c1] = stops[k + 1];
    const f = (t - t0) / (t1 - t0 || 1);
    lut[i * 3] = Math.round(c0[0] + (c1[0] - c0[0]) * f);
    lut[i * 3 + 1] = Math.round(c0[1] + (c1[1] - c0[1]) * f);
    lut[i * 3 + 2] = Math.round(c0[2] + (c1[2] - c0[2]) * f);
  }
  return lut;
}

/** 铁红（红外热像仪经典 iron） */
const iron = ramp([
  [0, [0, 0, 0]],
  [0.25, [70, 0, 90]],
  [0.5, [200, 30, 40]],
  [0.75, [235, 140, 20]],
  [1, [255, 255, 200]]
]);

/** 彩虹 */
const rainbow = ramp([
  [0, [20, 0, 80]],
  [0.2, [0, 60, 200]],
  [0.4, [0, 180, 200]],
  [0.6, [40, 200, 60]],
  [0.8, [240, 220, 40]],
  [1, [230, 30, 30]]
]);

/** 白热灰度 */
const gray = ramp([
  [0, [10, 10, 10]],
  [1, [245, 245, 245]]
]);

/** 热金属（hot） */
const hot = ramp([
  [0, [0, 0, 0]],
  [0.33, [120, 0, 0]],
  [0.66, [255, 120, 0]],
  [1, [255, 255, 255]]
]);

/** 温差双向：蓝（冷）→ 黑 → 红（热） */
const diverging = ramp([
  [0, [30, 80, 230]],
  [0.45, [40, 40, 90]],
  [0.5, [20, 20, 20]],
  [0.55, [90, 40, 40]],
  [1, [230, 50, 40]]
]);

export const PALETTES: Palette[] = [
  { id: 'iron', label: '铁红 Iron', lut: iron },
  { id: 'rainbow', label: '彩虹 Rainbow', lut: rainbow },
  { id: 'hot', label: '热金属 Hot', lut: hot },
  { id: 'gray', label: '灰度 Gray', lut: gray },
  { id: 'diverging', label: '温差双向', lut: diverging, diverging: true }
];

export function getPalette(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}
