import type { MaterialLayer } from './materials';

/** 一维多层墙体的热网络（单位面积） */
export interface ThermalNetwork {
  n: number;
  C: Float64Array;    // 节点热容 J/(m²K)
  G: Float64Array;    // 节点间导热 G[i] 连接 node i 与 i+1，长度 n-1
  x: Float64Array;    // 节点位置 m（外表面=0）
}

/**
 * 将分层构造离散为热网络
 * 每层至少 2 个节点，薄层（空气层）至少 2 节点；界面导热系数取调和平均
 */
export function buildNetwork(layers: MaterialLayer[], maxDx = 0.012): ThermalNetwork {
  interface Cell {
    k: number;
    rho: number;
    c: number;
    dx: number;
  }
  const cells: Cell[] = [];
  for (const l of layers) {
    const div = Math.max(2, Math.ceil(l.thickness / maxDx));
    const dx = l.thickness / div;
    for (let i = 0; i < div; i++) cells.push({ k: l.k, rho: l.rho, c: l.c, dx });
  }
  const n = cells.length;
  const C = new Float64Array(n);
  const G = new Float64Array(n - 1);
  const x = new Float64Array(n);
  let pos = 0;
  for (let i = 0; i < n; i++) {
    x[i] = pos + cells[i].dx / 2;
    // 节点热容 = 相邻半格之和
    const left = i > 0 ? cells[i - 1].dx / 2 : cells[i].dx / 2;
    const right = i < n - 1 ? cells[i].dx / 2 : cells[i].dx / 2;
    C[i] = cells[i].rho * cells[i].c * (left + right);
    pos += cells[i].dx;
  }
  for (let i = 0; i < n - 1; i++) {
    // 界面调和平均导热系数
    const dxL = cells[i].dx / 2;
    const dxR = cells[i + 1].dx / 2;
    const kEff = (dxL + dxR) / (dxL / cells[i].k + dxR / cells[i + 1].k);
    G[i] = kEff / (dxL + dxR);
  }
  return { n, C, G, x };
}

export interface Forcing {
  tAir: number;    // 气温 °C
  tSky: number;    // 天空温度 °C
  hOut: number;    // 外对流换热系数
  hRad: number;    // 长波辐射线性化换热系数
  qSolar: number;  // 表面吸收的太阳辐射 W/m²
  tIn: number;     // 室内温度 °C
  hIn: number;     // 内表面换热系数
}

/**
 * 一维墙体非稳态传热求解器（后向欧拉 + Thomas 追赶法，无条件稳定）
 * 外表面节点 index=0，内表面节点 n-1
 */
export class WallSolver {
  readonly net: ThermalNetwork;
  T: Float64Array;

  constructor(net: ThermalNetwork, initTemp: number) {
    this.net = net;
    this.T = new Float64Array(net.n).fill(initTemp);
  }

  get surfaceTemp(): number {
    return this.T[0];
  }

  /** 推进一个时间步 dt（秒） */
  step(dt: number, f: Forcing): void {
    const { n, C, G } = this.net;
    const a = new Float64Array(n); // 下对角
    const b = new Float64Array(n); // 主对角
    const c = new Float64Array(n); // 上对角
    const d = new Float64Array(n); // 右端项
    const T = this.T;

    for (let i = 0; i < n; i++) {
      const cap = C[i] / dt;
      let gL = 0, gR = 0;
      if (i > 0) gL = G[i - 1];
      if (i < n - 1) gR = G[i];
      b[i] = cap + gL + gR;
      if (i > 0) a[i] = -gL;
      if (i < n - 1) c[i] = -gR;
      d[i] = cap * T[i];
    }
    // 外表面边界：对流 + 长波 + 吸收太阳辐射
    b[0] += f.hOut + f.hRad;
    d[0] += f.hOut * f.tAir + f.hRad * f.tSky + f.qSolar;
    // 内表面边界
    b[n - 1] += f.hIn;
    d[n - 1] += f.hIn * f.tIn;

    // Thomas 算法
    for (let i = 1; i < n; i++) {
      const m = a[i] / b[i - 1];
      b[i] -= m * c[i - 1];
      d[i] -= m * d[i - 1];
    }
    T[n - 1] = d[n - 1] / b[n - 1];
    for (let i = n - 2; i >= 0; i--) {
      T[i] = (d[i] - c[i] * T[i + 1]) / b[i];
    }
  }
}

/** 长波辐射线性化换热系数 h_r = 4 eps sigma T_m^3 */
export function linearizedRadCoeff(emissivity: number, tempC: number): number {
  const tm = tempC + 273.15;
  return 4 * emissivity * 5.67e-8 * tm * tm * tm;
}
