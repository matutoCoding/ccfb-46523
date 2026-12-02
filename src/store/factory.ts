import type { FacadeParams, Project, SimParams, WeatherParams } from '../types';
import { randomDefects } from '../physics/geometry';
import { mulberry32 } from '../physics/simulation';

export const DEFAULT_FACADE: FacadeParams = {
  floors: 30,
  floorHeight: 3.0,
  bays: 8,
  bayWidth: 3.6,
  marginX: 0.6,
  marginBottom: 3.6,
  marginTop: 1.2,
  windowW: 1.8,
  windowH: 1.5,
  windowSill: 0.9,
  finish: 'ceramic',
  orientation: 180 // 南向
};

export const DEFAULT_WEATHER: WeatherParams = {
  date: '2026-11-18', // 秋冬晴天，昼夜温差大，适合红外检测
  lat: 31.23,         // 上海
  ambientMax: 16,
  ambientMin: 7,
  windSpeed: 2.0,
  cloudCover: 0.1,
  humidity: 0.65
};

export const DEFAULT_SIM: SimParams = {
  dx: 0.1,
  dtMin: 10,
  spinUpHours: 72,
  cameraNoiseK: 0.08
};

export function createDefaultProject(name = '测试楼·30层南立面'): Project {
  const facade = { ...DEFAULT_FACADE };
  const defects = randomDefects(facade, 24, mulberry32(20261203), []);
  const now = Date.now();
  return {
    id: 'proj_' + now.toString(36),
    name,
    address: '测试小区 1 号楼（仿真测试数据）',
    createdAt: now,
    updatedAt: now,
    facade,
    weather: { ...DEFAULT_WEATHER },
    sim: { ...DEFAULT_SIM },
    defects,
    thermalImages: [],
    paletteId: 'iron',
    windowCenter: 12,
    windowWidth: 8
  };
}

export function createBlankProject(): Project {
  const p = createDefaultProject('新项目 ' + new Date().toLocaleDateString('zh-CN'));
  p.defects = [];
  p.address = '';
  return p;
}
