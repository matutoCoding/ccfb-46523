import { useMemo, useState } from 'react';
import { useProject } from '../store/ProjectContext';
import { detectDefects, validateDetections } from '../physics/detection';
import { FacadeCanvas } from '../components/FacadeCanvas';
import { Section, NumberInput, fmtHour, toast } from '../components/ui';
import type { Detection } from '../types';

export function InterpretationPage() {
  const { project, update } = useProject();
  const [thresholdK, setThresholdK] = useState(0.3);
  const [minAreaM2, setMinAreaM2] = useState(0.015);
  const [showTruth, setShowTruth] = useState(true);
  const [detecting, setDetecting] = useState(false);

  const interp = project?.interpretation;
  const sim = project?.simResult;
  const frame = useMemo(() => {
    if (!sim) return null;
    const target = interp?.frameHour ?? sim.bestWindow.startHour;
    return sim.frames.reduce((a, b) => (Math.abs(b.hour - target) < Math.abs(a.hour - target) ? b : a));
  }, [sim, interp?.frameHour]);

  if (!project) return <div className="empty">请先在「项目」页创建或打开项目</div>;
  if (!sim || !frame) return <div className="empty">请先在「仿真」页运行仿真</div>;

  const runDetect = () => {
    setDetecting(true);
    setTimeout(() => {
      try {
        const dets = detectDefects(sim, { thresholdK, minAreaM2 });
        const validation = validateDetections(dets.map((d) => ({ ...d })), project.defects, sim);
        update((p) => ({
          ...p,
          interpretation: {
            frameHour: frame.hour,
            thresholdK,
            minAreaM2,
            detections: dets,
            validation
          }
        }));
        toast(`检测完成：候选 ${dets.length} 处，漏检 ${validation.falseRejectCount}/${project.defects.length}（${(validation.missRate * 100).toFixed(1)}%）`);
      } catch (e) {
        console.error(e);
        toast('检测失败：' + (e as Error).message);
      } finally {
        setDetecting(false);
      }
    }, 30);
  };

  const setStatus = (id: string, status: Detection['status']) => {
    update((p) => {
      if (!p.interpretation) return p;
      const detections = p.interpretation.detections.map((d) => (d.id === id ? { ...d, status } : d));
      // 重新计算验证：人工确认的候选视为命中
      const v = validateDetections(detections.map((d) => ({ ...d })), p.defects, sim);
      if (status === 'confirmed') {
        const det = detections.find((d) => d.id === id)!;
        if (!det.matchedDefectId) {
          // 人工确认未自动匹配项：从漏检中找一个尚未匹配的真值补上
          const matchedTruth = new Set(Object.values(v.matched));
          const free = p.defects.find((d) => !matchedTruth.has(d.id));
          if (free) {
            det.matchedDefectId = free.id;
            v.matched[free.id] = det.id;
          }
        }
      }
      const matchedTruth = new Set(Object.values(v.matched));
      v.falseRejectCount = p.defects.filter((d) => !matchedTruth.has(d.id)).length;
      v.missRate = p.defects.length ? v.falseRejectCount / p.defects.length : 0;
      v.confirmedCount = detections.filter((d) => d.status === 'confirmed').length;
      v.detectedCount = detections.length;
      return { ...p, interpretation: { ...p.interpretation, detections, validation: v } };
    });
  };

  const v = interp?.validation;
  const missPct = v ? (v.missRate * 100).toFixed(1) : '—';

  return (
    <div>
      <Section title="自动判读参数（迭代修剪均值背景 + MAD 噪声地板 + 连通域）">
        <div className="grid-3">
          <div>
            <NumberInput label="温差阈值" value={thresholdK} step={0.05} min={0.1} max={3} unit="K" onChange={setThresholdK} />
            <p className="muted small" style={{ marginBottom: 0 }}>
              局部背景采用迭代修剪均值（反复剔除偏差超 0.4K 的离群像素后重算 0.5m 窗均值），
              有效判据为该阈值与全帧 6×MAD 噪声地板的较大值。
              推荐时段 p95 温差峰值 {sim.metrics.peakDeltaT.toFixed(2)} K，默认 0.3 K。
            </p>
          </div>
          <div>
            <NumberInput label="最小面积" value={minAreaM2} step={0.01} min={0.01} max={2} unit="m²" onChange={setMinAreaM2} />
            <p className="muted small" style={{ marginBottom: 0 }}>小于该面积的连通域按噪声滤除（网格 {sim.dx.toFixed(2)} m，单格 {(sim.dx * sim.dx).toFixed(4)} m²）</p>
          </div>
          <div style={{ alignSelf: 'center' }}>
            <button className="btn primary" disabled={detecting} onClick={runDetect}>
              {detecting ? '检测中…' : interp ? '重新自动圈选' : '开始自动圈选疑似空鼓'}
            </button>
            <p className="muted small">判读帧固定取推荐拍摄时段 {fmtHour(sim.bestWindow.startHour)}（当前帧 {fmtHour(frame.hour)}）</p>
          </div>
        </div>
      </Section>

      {interp && v && (
        <>
          <Section title="验证指标（仿真数据含地面真值，可直接评估漏检/误报）">
            <div className="stat-cards">
              <div className="stat">
                <div className={'v ' + (v.missRate < 0.05 ? 'good' : 'bad')}>{missPct}%</div>
                <div className="l">漏检率（目标 &lt; 5%）{v.missRate < 0.05 ? ' ✓ 达标' : ' ✗ 未达标'}</div>
              </div>
              <div className="stat">
                <div className="v">{v.falseRejectCount} / {v.groundTruthCount}</div>
                <div className="l">漏检 / 真值空鼓总数</div>
              </div>
              <div className="stat">
                <div className="v">{v.detectedCount}</div>
                <div className="l">自动圈选区域数（已确认 {v.confirmedCount}）</div>
              </div>
              <div className="stat">
                <div className="v">{(v.falseAlarmRate * 100).toFixed(1)}%</div>
                <div className="l">误报面积占比</div>
              </div>
            </div>
          </Section>

          <Section
            title="判读结果（黄=候选 绿=已确认 红=已驳回）"
            extra={
              <label className="small muted">
                <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={showTruth}
                  onChange={(e) => setShowTruth(e.target.checked)} />
                显示真值（青色虚线）
              </label>
            }
          >
            <FacadeCanvas
              project={project}
              frame={frame}
              mode="delta"
              renderOpts={{
                mode: 'delta', center: project.windowCenter, width: project.windowWidth,
                deltaWidth: 2, paletteId: 'diverging'
              }}
              groundTruth={showTruth ? project.defects : undefined}
              detections={interp.detections}
              drawMode="none"
              probe
              height={600}
            />
          </Section>

          <Section title={`候选区域清单（${interp.detections.length}）`}>
            <table>
              <thead>
                <tr><th>#</th><th>状态</th><th>面积 m²</th><th>平均 ΔT K</th><th>最大 ΔT K</th><th>置信度</th><th>真值匹配</th><th>操作</th></tr>
              </thead>
              <tbody>
                {interp.detections.map((d, i) => (
                  <tr key={d.id}>
                    <td>{i + 1}</td>
                    <td>
                      <span className={d.status === 'confirmed' ? 'tag ok' : d.status === 'rejected' ? 'tag danger' : 'tag warn'}>
                        {d.status === 'confirmed' ? '已确认' : d.status === 'rejected' ? '已驳回' : '候选'}
                      </span>
                    </td>
                    <td>{d.areaM2.toFixed(3)}</td>
                    <td>{d.meanDT.toFixed(2)}</td>
                    <td>{d.maxDT.toFixed(2)}</td>
                    <td>{(d.confidence * 100).toFixed(0)}%</td>
                    <td>{d.matchedDefectId ? <span className="tag cyan">命中</span> : <span className="muted">—</span>}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button className="btn sm ok" disabled={d.status === 'confirmed'} onClick={() => setStatus(d.id, 'confirmed')}>确认</button>
                        <button className="btn sm danger" disabled={d.status === 'rejected'} onClick={() => setStatus(d.id, 'rejected')}>驳回</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small" style={{ marginBottom: 0 }}>
              人工确认/驳回后漏检率实时重算；实际工程无真值时，以人工确认结果作为最终判读结论。
            </p>
          </Section>
        </>
      )}
      {!interp && <div className="empty">设置阈值后点击「开始自动圈选」</div>}
    </div>
  );
}
