export interface ViewTransform {
  scale: number;   // 米 -> 像素
  offsetX: number; // 米原点（左下）对应的画布像素 x
  offsetY: number; // 米原点（左下）对应的画布像素 y（注意 y 翻转）
  heightM: number;
}

/** 计算适配视图（留 24px 边距） */
export function fitView(canvasW: number, canvasH: number, widthM: number, heightM: number): ViewTransform {
  const pad = 24;
  const scale = Math.min((canvasW - pad * 2) / widthM, (canvasH - pad * 2) / heightM);
  const drawW = widthM * scale;
  const drawH = heightM * scale;
  return {
    scale,
    offsetX: (canvasW - drawW) / 2,
    offsetY: (canvasH + drawH) / 2,
    heightM
  };
}

/** 米制坐标 -> 画布像素 */
export function mToPx(v: ViewTransform, x: number, y: number): [number, number] {
  return [v.offsetX + x * v.scale, v.offsetY - y * v.scale];
}

/** 画布像素 -> 米制坐标 */
export function pxToM(v: ViewTransform, px: number, py: number): { x: number; y: number } {
  return { x: (px - v.offsetX) / v.scale, y: (v.offsetY - py) / v.scale };
}

export function viewportRect(v: ViewTransform, widthM: number, heightM: number, dpr: number) {
  const [x0, yTop] = mToPx(v, 0, heightM);
  const w = widthM * v.scale;
  const h = heightM * v.scale;
  return { x: Math.round(x0 * dpr), y: Math.round(yTop * dpr), w: Math.round(w * dpr), h: Math.round(h * dpr) };
}
