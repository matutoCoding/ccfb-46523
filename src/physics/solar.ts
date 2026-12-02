import type { Orientation, WeatherParams } from '../types';

const DEG = Math.PI / 180;

/** 太阳赤纬角（弧度），Cooper 方程 */
export function declination(dayOfYear: number): number {
  return -23.45 * DEG * Math.cos((360 * DEG) * ((dayOfYear + 284) / 365));
}

/** 时差修正（小时） */
function equationOfTime(dayOfYear: number): number {
  const b = (360 * DEG) * (dayOfYear - 81) / 365;
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

export function dayOfYear(date: string): number {
  const d = new Date(date + 'T00:00:00Z');
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86400000) + 1;
}

/** 太阳高度角/方位角（方位角 0=正南，东负西正，便于立面投影） */
export function solarPosition(date: string, lat: number, hour: number) {
  const doy = dayOfYear(date);
  const decl = declination(doy);
  const eot = equationOfTime(doy) / 60;
  const solarTime = hour + eot; // 忽略经度-标准子午线差，近似当地真太阳时
  const omega = (solarTime - 12) * 15 * DEG;
  const phi = lat * DEG;
  const sinH = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(omega);
  const height = Math.asin(Math.max(-1, Math.min(1, sinH)));
  // 相对正南的方位角余弦：cos(Az_s) = (sinH·sinφ - sinδ)/(cosH·cosφ)
  const cosAz = (sinH * Math.sin(phi) - Math.sin(decl)) / (Math.cos(phi) * Math.cos(height) + 1e-9);
  let azFromSouth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (omega < 0) azFromSouth = -azFromSouth; // 上午太阳在南偏东，方位角取负
  return { height, azFromSouth, omega };
}

/**
 * 立面上的太阳入射角余弦
 * 立面法线方位角 orientation（0=北 90=东 180=南 270=西）
 */
export function facadeIncidenceCosine(date: string, lat: number, hour: number, orientation: Orientation): number {
  const { height, azFromSouth } = solarPosition(date, lat, hour);
  if (height <= 0) return 0;
  // 立面法线相对正南的方位角：南=0，东=-90°，西=+90°，北=±180°
  const wallAzFromSouth = ((orientation - 180) * DEG);
  const azDiff = azFromSouth - wallAzFromSouth;
  const cosI = Math.cos(height) * Math.cos(azDiff); // 竖直立面入射角余弦
  return Math.max(0, cosI);
}

/** 大气透明度（Kasten 简化晴空模型） */
function clearSkyTransmittance(height: number): number {
  const airMass = 1 / (Math.sin(height) + 0.5057 * Math.pow(height / DEG + 6.0799, -1.6364));
  return 0.7 ** Math.pow(airMass, 0.678);
}

/** 太阳常数 W/m² */
const SOLAR_CONSTANT = 1367;

export interface SolarFlux {
  direct: number;   // 立面接收的直射 W/m²
  diffuse: number;  // 散射 W/m²
  total: number;
}

/** 计算某时刻立面接收的太阳辐射（含云量削弱） */
export function facadeSolarFlux(w: WeatherParams, hour: number, orientation: Orientation): SolarFlux {
  const { height } = solarPosition(w.date, w.lat, hour);
  if (height <= 0) return { direct: 0, diffuse: 0, total: 0 };
  const tau = clearSkyTransmittance(height);
  const gClear = SOLAR_CONSTANT * tau * Math.sin(height); // 水平面总辐射
  // 云量对直射削弱强、对散射削弱弱
  const directFactor = Math.max(0, 1 - 1.4 * w.cloudCover);
  const diffuseFactor = 1 - 0.55 * w.cloudCover;
  const gDirect = gClear * 0.82 * directFactor;
  const gDiffuse = gClear * 0.18 * diffuseFactor;
  const cosI = facadeIncidenceCosine(w.date, w.lat, hour, orientation);
  // 竖直立面散射取半球各向同性近似的一半
  const direct = gDirect * cosI;
  const diffuse = gDiffuse * 0.5;
  return { direct, diffuse, total: direct + diffuse };
}

/** 气温日变化曲线：正弦-指数模型，最低约日出前后 5:30，最高约 14:30 */
export function ambientTemperature(w: WeatherParams, hour: number): number {
  const tMin = 5.5, tMax = 14.5;
  const mean = (w.ambientMax + w.ambientMin) / 2;
  const amp = (w.ambientMax - w.ambientMin) / 2;
  if (hour <= tMin) {
    // 夜间到最低温：余弦下降段
    return mean - amp * Math.cos(((hour + 24 - tMax) / (tMin + 24 - tMax)) * Math.PI);
  }
  if (hour <= tMax) {
    return mean - amp * Math.cos(((hour - tMin) / (tMax - tMin)) * Math.PI);
  }
  // 14:30 后指数衰减至次日最低
  const nightLen = tMin + 24 - tMax;
  const tau = nightLen / 2.2;
  const endVal = mean - amp;
  return endVal + (w.ambientMax - endVal) * Math.exp(-(hour - tMax) / tau);
}

/** 天空有效温度（用于长波辐射换热），Swinbank 模型 */
export function skyTemperature(ambientC: number, cloudCover: number): number {
  const ta = ambientC + 273.15;
  const tSkyClear = 0.0552 * Math.pow(ta, 1.5);
  // 多云时趋近环境温度
  const tSky = tSkyClear * (1 - cloudCover) + ta * cloudCover;
  return tSky - 273.15;
}

/** 室外对流换热系数 W/(m²K)，McAdons 风速经验式 h=5.6+4.0v（迎风面） */
export function outdoorConvection(windSpeed: number): number {
  return 5.6 + 4.0 * Math.max(0, windSpeed);
}
