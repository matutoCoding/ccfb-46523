import { useMemo, useState } from 'react';
import { useProject } from '../store/ProjectContext';
import { runSimulation } from '../physics/simulation';
import { ambientTemperature, facadeSolarFlux } from '../physics/solar';
import { MATERIALS } from '../physics/materials';
import { FacadeCanvas } from '../components/FacadeCanvas';
import { Field, NumberInput, Section, fmtHour, toast } from '../components/ui';
import { PALETTES } from '../webgl/palettes';
import type { RenderMode } from '../webgl/renderer';
import type { WeatherParams } from '../types';

export function SimulationPage() {
  const { project, update } = useProject();
  const [running, setRunning] = useState(false);
  const [hour, setHour] = useState(6);
  const [mode, setMode] = useState<RenderMode>('thermal');
  const [deltaWidth, setDeltaWidth] = useState(2);

  const sim = project?.simResult;
  const frame = useMemo(() => {
    if (!sim) return null;
    return sim.frames.reduce((a, b) => (Math.abs(b.hour - hour) < Math.abs(a.hour - hour) ? b : a));
  }, [sim, hour]);

  if (!project) return <div className="empty">请先在「项目」页创建或打开项目</div>;
  const w = project.weather;
  const sp = project.sim;

  const setWeather = (patch: Partial<WeatherParams>) =>
    update((p) => ({ ...p, weather: { ...p.weather, ...patch }, simResult: undefined, interpretation: undefined }));
  const setSim = (patch: Partial<typeof sp>) =>
    update((p) => ({ ...p, sim: { ...p.sim, ...patch }, simResult: undefined, interpretation: undefined }));

  const run = async () => {
    if (project.defects.length === 0) {
      toast('请先在「立面建模」页添加至少一处空鼓');
      return;
    }
    setRunning(true);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const t0 = performance.now();
      const result = runSimulation(project);
      // 自动适配温窗
      const first = result.frames[12] ?? result.frames[0];
      let tMin = Infinity, tMax = -Infinity;
      for (const t of first.temp) {
        if (!Number.isFinite(t)) continue;
        if (t < tMin) tMin = t;
        if (t > tMax) tMax = t;
      }
      update((p) => ({
        ...p,
        simResult: result,
        interpretation: undefined,
        windowCenter: Math.round(((tMin + tMax) / 2) * 10) / 10,
        windowWidth: Math.round((tMax - tMin + 1) * 10) / 10,
        paletteId: p.paletteId
      }));
      setHour(result.bestWindow.startHour + 0.3);
      toast(`仿真完成，用时 ${(performance.now() - t0).toFixed(0)} ms，峰值温差 ${result.metrics.peakDeltaT.toFixed(2)} K`);
    } catch (e) {
      console.error(e);
      toast('仿真失败：' + (e as Error).message);
    } finally {
      setRunning(false);
    }
  };

  // 曲线（逐小时聚合）
  const curve = sim?.signalCurve ?? [];
  const hourly = useMemo(() => {
    const out: { hour: number; v: number; solar: number }[] = [];
    for (let h = 0; h < 24; h++) {
      const pts = curve.filter((c) => c.hour >= h && c.hour < h + 1);
      if (!pts.length) continue;
      out.push({
        hour: h,
        v: pts.reduce((s, p) => s + p.p95AbsDT, 0) / pts.length,
        solar: pts.reduce((s, p) => s + p.solar, 0) / pts.length
      });
    }
    return out;
  }, [curve]);
  const maxV = Math.max(0.5, ...hourly.map((h) => h.v));

  const mat = MATERIALS[project.facade.finish];

  return (
    <div>
      <Section title="气象与日照参数">
        <div className="grid-3">
          <Field label="日期">
            <input type="date" value={w.date} onChange={(e) => setWeather({ date: e.target.value })} />
          </Field>
          <NumberInput label="纬度" value={w.lat} step={0.1} min={-90} max={90} unit="°" onChange={(v) => setWeather({ lat: v })} />
          <NumberInput label="最高气温" value={w.ambientMax} step={0.5} unit="°C" onChange={(v) => setWeather({ ambientMax: v })} />
          <NumberInput label="最低气温" value={w.ambientMin} step={0.5} unit="°C" onChange={(v) => setWeather({ ambientMin: v })} />
          <NumberInput label="风速" value={w.windSpeed} step={0.1} min={0} max={20} unit="m/s" onChange={(v) => setWeather({ windSpeed: v })} />
          <NumberInput label="云量" value={w.cloudCover} step={0.05} min={0} max={1} onChange={(v) => setWeather({ cloudCover: v })} />
          <NumberInput label="相对湿度" value={w.humidity} step={0.05} min={0} max={1} onChange={(v) => setWeather({ humidity: v })} />
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          日照由日期、纬度、立面朝向按太阳轨迹 + 晴空透射模型逐时计算；气温采用正弦-指数日变化模型；
          当前朝向正午立面直射约 {facadeSolarFlux(w, 12, project.facade.orientation).direct.toFixed(0)} W/m²，
          表面吸收 {mat.solarAbsorptivity} × 总辐射。
        </p>
      </Section>

      <Section title="传热求解参数">
        <div className="grid-3">
          <NumberInput label="表面网格间距" value={sp.dx} step={0.01} min={0.02} max={0.2} unit="m"
            onChange={(v) => setSim({ dx: v })} />
          <NumberInput label="时间步长" value={sp.dtMin} step={5} min={2} max={30} unit="min"
            onChange={(v) => setSim({ dtMin: v })} />
          <NumberInput label="预模拟时长" value={sp.spinUpHours} step={12} min={24} max={168} unit="h"
            onChange={(v) => setSim({ spinUpHours: v })} />
          <NumberInput label="相机噪声 NETD" value={sp.cameraNoiseK} step={0.02} min={0} max={0.5} unit="K"
            onChange={(v) => setSim({ cameraNoiseK: v })} />
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" disabled={running} onClick={run}>
            {running ? '求解中…' : sim ? '重新运行全天仿真' : '运行全天表面温度仿真'}
          </button>
          {sim && <span className="tag ok">网格 {sim.nx}×{sim.ny} · {sim.frames.length} 帧 · 已存 IndexedDB</span>}
          <span className="muted small">一维多层墙体非稳态导热（后向欧拉隐式，无条件稳定），空鼓以空气层替换粘结层建模</span>
        </div>
      </Section>

      {sim && frame && (
        <>
          <Section
            title="表面温度场"
            extra={
              <div className="row">
                <button className={'btn sm' + (mode === 'thermal' ? ' primary' : '')} onClick={() => setMode('thermal')}>温度场</button>
                <button className={'btn sm' + (mode === 'delta' ? ' primary' : '')} onClick={() => setMode('delta')}>温差 ΔT</button>
                <Field label="调色板">
                  <select style={{ width: 130 }} value={project.paletteId}
                    onChange={(e) => update({ paletteId: e.target.value })}>
                    {PALETTES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                </Field>
              </div>
            }
          >
            <div className="grid-2" style={{ marginBottom: 10 }}>
              <label className="field">
                <span>温窗中心 {project.windowCenter.toFixed(1)} °C{mode === 'delta' ? '（温差模式不使用）' : ''}</span>
                <input type="range" min={-10} max={45} step={0.5} value={project.windowCenter}
                  onChange={(e) => update({ windowCenter: Number(e.target.value) })} disabled={mode === 'delta'} />
              </label>
              <label className="field">
                <span>温窗宽度 {project.windowWidth.toFixed(1)} K</span>
                <input type="range" min={1} max={25} step={0.5} value={project.windowWidth}
                  onChange={(e) => update({ windowWidth: Number(e.target.value) })} disabled={mode === 'delta'} />
              </label>
              {mode === 'delta' && (
                <label className="field">
                  <span>温差满量程 ±{deltaWidth.toFixed(1)} K</span>
                  <input type="range" min={0.5} max={6} step={0.1} value={deltaWidth}
                    onChange={(e) => setDeltaWidth(Number(e.target.value))} />
                </label>
              )}
            </div>
            <FacadeCanvas
              project={project}
              frame={frame}
              mode={mode}
              renderOpts={{
                mode, center: project.windowCenter, width: project.windowWidth,
                deltaWidth, paletteId: mode === 'delta' ? 'diverging' : project.paletteId
              }}
              groundTruth={project.defects}
              drawMode="none"
              probe
              height={600}
            />
            <div className="row" style={{ marginTop: 12 }}>
              <span className="small muted">时刻</span>
              <input type="range" min={0} max={24} step={0.25} value={hour}
                onChange={(e) => setHour(Number(e.target.value))} style={{ flex: 1 }} />
              <b style={{ minWidth: 52 }}>{fmtHour(hour)}</b>
              <span className="small muted">气温 {ambientTemperature(w, hour).toFixed(1)} °C</span>
              <span className="small muted">墙面吸收日照 {(facadeSolarFlux(w, hour, project.facade.orientation).total * mat.solarAbsorptivity).toFixed(0)} W/m²</span>
            </div>
          </Section>

          <Section title="最佳拍摄时段推荐">
            <div className="stat-cards">
              <div className="stat">
                <div className="v">{fmtHour(sim.bestWindow.startHour)}–{fmtHour(sim.bestWindow.endHour)}</div>
                <div className="l">推荐拍摄窗口（60 min 滑窗最优）</div>
              </div>
              <div className="stat">
                <div className="v">{sim.metrics.peakDeltaT.toFixed(2)} K</div>
                <div className="l">空鼓 p95 温差峰值（{fmtHour(sim.metrics.peakHour)}）</div>
              </div>
              <div className="stat">
                <div className="v">{sp.cameraNoiseK.toFixed(2)} K</div>
                <div className="l">相机 NETD，信噪比 {sp.cameraNoiseK > 0 ? (sim.metrics.peakDeltaT / sp.cameraNoiseK).toFixed(1) : '—'}</div>
              </div>
              <div className="stat">
                <div className="v">{project.defects.length}</div>
                <div className="l">参与仿真的空鼓数量</div>
              </div>
            </div>
            <p className="small" style={{ marginTop: 12, color: 'var(--accent-2)' }}>
              判据说明：{sim.bestWindow.reason}
            </p>
            <div className="chart-bars">
              {hourly.map((h) => {
                const inBest = h.hour >= Math.floor(sim.bestWindow.startHour) && h.hour < Math.ceil(sim.bestWindow.endHour);
                return (
                  <div
                    key={h.hour}
                    className={'bar' + (inBest ? ' best' : '')}
                    style={{ height: `${(h.v / maxV) * 100}%` }}
                    title={`${fmtHour(h.hour)} p95|ΔT|=${h.v.toFixed(2)}K 日照=${h.solar.toFixed(0)}W/m²`}
                  />
                );
              })}
            </div>
            <div className="chart-axis">
              <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
            </div>
            <p className="muted small" style={{ marginBottom: 0 }}>
              柱高为该小时空鼓格点 p95|ΔT|，绿色柱为推荐窗口；将鼠标移到温度场上可读取任意点温度与温差。
            </p>
          </Section>
        </>
      )}
      {!sim && <div className="empty">设置参数后点击「运行全天表面温度仿真」</div>}
    </div>
  );
}
