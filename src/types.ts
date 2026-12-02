// 全局领域类型定义

/** 朝向（立面法线方位角，0=北 90=东 180=南 270=西） */
export type Orientation = 0 | 90 | 180 | 270;

/** 饰面材料标识 */
export type FinishId = 'ceramic' | 'coating' | 'marble' | 'mosaic';

/** 楼层/窗洞参数 */
export interface FacadeParams {
  floors: number;            // 楼层数
  floorHeight: number;       // 每层层高 m
  bays: number;              // 开间数
  bayWidth: number;          // 每开间宽 m
  marginX: number;           // 左右边墙宽 m
  marginBottom: number;      // 底层边墙高 m
  marginTop: number;         // 顶部女儿墙高 m
  windowW: number;           // 窗宽 m
  windowH: number;           // 窗高 m
  windowSill: number;        // 窗台距本层地面高度 m
  finish: FinishId;
  orientation: Orientation;
}

/** 多边形（米制立面坐标，原点左下角） */
export interface Polygon {
  points: { x: number; y: number }[];
}

/** 空鼓缺陷（地面真值 / 人工标注共用） */
export interface Defect {
  id: string;
  polygon: Polygon;
  gapMm: number;             // 空气层厚度 mm
  createdAt: number;
  source: 'manual' | 'random' | 'detected';
  confirmed?: boolean;       // 判读页人工确认状态
  rejected?: boolean;        // 人工误报驳回
  note?: string;
}

/** 气象与日照参数 */
export interface WeatherParams {
  date: string;              // ISO yyyy-mm-dd
  lat: number;               // 纬度 deg
  ambientMax: number;        // 当日最高气温 °C
  ambientMin: number;        // 当日最低气温 °C
  windSpeed: number;         // 风速 m/s
  cloudCover: number;        // 云量 0..1（削弱直射）
  humidity: number;          // 相对湿度 0..1
}

/** 仿真控制参数 */
export interface SimParams {
  dx: number;                // 表面网格间距 m
  dtMin: number;             // 时间步长 min
  spinUpHours: number;       // 预模拟小时数（达到周期稳态）
  cameraNoiseK: number;      // 红外相机噪声标准差 °C
}

/** 单时刻表面温度场结果（全立面网格，行优先，y 从下到上） */
export interface SimFrame {
  hour: number;              // 0..24
  temp: Float32Array;       // 表面温度 °C
  dT: Float32Array;         // 与健康基线的温差（空鼓特征信号）
}

/** 完整仿真结果 */
export interface SimResult {
  id: string;
  createdAt: number;
  paramsHash: string;
  widthM: number;
  heightM: number;
  nx: number;
  ny: number;
  dx: number;
  solidMask: Uint8Array;     // 1=墙体 0=窗洞
  frames: SimFrame[];        // 一天逐时刻
  /** 每个时刻的空鼓综合温差指标，用于推荐拍摄时段 */
  signalCurve: { hour: number; meanAbsDT: number; p95AbsDT: number; ambient: number; solar: number }[];
  bestWindow: { startHour: number; endHour: number; reason: string };
  metrics: SimMetrics;
}

export interface SimMetrics {
  healthyMeanRange: [number, number];
  defectMeanRange: [number, number];
  peakDeltaT: number;
  peakHour: number;
}

/** 判读结果（自动检测 + 人工修正后的状态） */
export interface Detection {
  id: string;
  polygon: Polygon;
  meanDT: number;
  maxDT: number;
  areaM2: number;
  confidence: number;        // 0..1
  status: 'candidate' | 'confirmed' | 'rejected';
  matchedDefectId?: string;  // 与地面真值匹配（仿真数据验证用）
}

export interface InterpretationState {
  frameHour: number;
  thresholdK: number;        // 判读温差阈值 K
  minAreaM2: number;
  detections: Detection[];
  validation?: DetectionValidation;
}

/** 检测验证（仅仿真数据可算，因为有真值） */
export interface DetectionValidation {
  groundTruthCount: number;
  detectedCount: number;
  confirmedCount: number;
  falseRejectCount: number;  // 漏检数
  missRate: number;          // 漏检率
  falseAlarmRate: number;    // 误报率（按面积）
  matched: Record<string, string>; // defectId -> detectionId
}

/** 导入的真实热像图 */
export interface ThermalImage {
  id: string;
  name: string;
  createdAt: number;
  dataUrl: string;           // 原图（灰度/伪彩 PNG）
  width: number;
  height: number;
  tMin: number;              // 标定温度下限
  tMax: number;              // 标定温度上限
  /** 叠加变换：在立面米制坐标中的四角映射 */
  quad: { x: number; y: number }[];
  opacity: number;
}

/** 项目持久化结构 */
export interface Project {
  id: string;
  name: string;
  address: string;
  createdAt: number;
  updatedAt: number;
  facade: FacadeParams;
  weather: WeatherParams;
  sim: SimParams;
  defects: Defect[];
  simResult?: SimResult;
  interpretation?: InterpretationState;
  thermalImages: ThermalImage[];
  paletteId: string;
  windowCenter: number;      // 伪彩温窗中心 °C
  windowWidth: number;       // 伪彩温窗宽度 K
}
