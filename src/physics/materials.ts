import type { FinishId } from '../types';

/** 材料热物性（分层构造，从室外到室内） */
export interface MaterialLayer {
  name: string;
  k: number;        // 导热系数 W/(m·K)
  rho: number;      // 密度 kg/m³
  c: number;        // 比热容 J/(kg·K)
  thickness: number;// 厚度 m
}

export interface FinishMaterial {
  id: FinishId;
  label: string;
  /** 太阳辐射吸收率（0..1），决定日照升温幅度 */
  solarAbsorptivity: number;
  /** 长波发射率 */
  emissivity: number;
  layers: MaterialLayer[];
  /** 空鼓空气层的典型厚度选项 mm */
  gapOptions: number[];
}

/**
 * 饰面 + 粘结层 + 基层墙体的典型构造参数
 * 参考《民用建筑热工设计规范》GB 50176 及常用材料手册取值
 */
export const MATERIALS: Record<FinishId, FinishMaterial> = {
  ceramic: {
    id: 'ceramic',
    label: '陶瓷面砖（湿贴）',
    solarAbsorptivity: 0.72,
    emissivity: 0.92,
    gapOptions: [2, 4, 6, 10],
    layers: [
      { name: '陶瓷面砖', k: 1.5, rho: 2400, c: 840, thickness: 0.01 },
      { name: '水泥砂浆粘结层', k: 0.93, rho: 1800, c: 1050, thickness: 0.02 },
      { name: '混凝土基层', k: 1.74, rho: 2400, c: 920, thickness: 0.2 }
    ]
  },
  coating: {
    id: 'coating',
    label: '外墙涂料',
    solarAbsorptivity: 0.55,
    emissivity: 0.9,
    gapOptions: [1, 2, 4],
    layers: [
      { name: '涂料腻子层', k: 0.7, rho: 1400, c: 1000, thickness: 0.005 },
      { name: '抹灰层', k: 0.87, rho: 1700, c: 1050, thickness: 0.02 },
      { name: '加气混凝土基层', k: 0.22, rho: 600, c: 1000, thickness: 0.2 }
    ]
  },
  marble: {
    id: 'marble',
    label: '石材干挂（花岗岩）',
    solarAbsorptivity: 0.6,
    emissivity: 0.9,
    gapOptions: [5, 10, 20, 30],
    layers: [
      { name: '花岗岩面板', k: 3.0, rho: 2800, c: 790, thickness: 0.025 },
      { name: '干挂空气腔', k: 0.026, rho: 1.2, c: 1005, thickness: 0.05 },
      { name: '混凝土基层', k: 1.74, rho: 2400, c: 920, thickness: 0.2 }
    ]
  },
  mosaic: {
    id: 'mosaic',
    label: '玻璃马赛克',
    solarAbsorptivity: 0.65,
    emissivity: 0.9,
    gapOptions: [1, 2, 4, 6],
    layers: [
      { name: '马赛克面层', k: 1.1, rho: 2200, c: 800, thickness: 0.006 },
      { name: '粘结层', k: 0.93, rho: 1800, c: 1050, thickness: 0.015 },
      { name: '混凝土基层', k: 1.74, rho: 2400, c: 920, thickness: 0.2 }
    ]
  }
};

export const MATERIAL_LIST = Object.values(MATERIALS);

/** 空气在 20°C 的热物性（空鼓层） */
export const AIR = { k: 0.026, rho: 1.2, c: 1005 };

/**
 * 空鼓墙体分层：粘结层完全失效，由空气层整体取代原砂浆层
 * （空气层厚度 = 原粘结层厚度与设定空鼓厚度的较大者），
 * 这是面砖脱落前粘结界面脱空的真实构造；面层与基层保留。
 */
export function buildDefectLayers(base: FinishMaterial, gapMm: number): MaterialLayer[] {
  const layers = base.layers.map((l) => ({ ...l }));
  const bond = layers[1];
  const airThickness = Math.max(bond.thickness, gapMm / 1000);
  bond.name = '空鼓空气层（粘结层失效）';
  bond.k = AIR.k;
  bond.rho = AIR.rho;
  bond.c = AIR.c;
  bond.thickness = airThickness;
  return layers;
}

/** 墙体单位面积热物性：总热阻 R (m²K/W) 与总热容 C (J/m²K) */
export function wallRC(layers: MaterialLayer[]): { R: number; C: number } {
  let R = 0;
  let C = 0;
  for (const l of layers) {
    R += l.thickness / l.k;
    C += l.rho * l.c * l.thickness;
  }
  return { R, C };
}
