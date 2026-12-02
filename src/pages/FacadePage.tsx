import { useMemo, useRef, useState } from 'react';
import { useProject } from '../store/ProjectContext';
import { MATERIAL_LIST } from '../physics/materials';
import { buildGeometry, polygonArea, randomDefects } from '../physics/geometry';
import { mulberry32 } from '../physics/simulation';
import { FacadeCanvas, type FacadeCanvasHandle } from '../components/FacadeCanvas';
import { Field, NumberInput, Section, toast } from '../components/ui';
import type { Defect, FacadeParams, Polygon } from '../types';

const ORIENTATIONS: { v: FacadeParams['orientation']; label: string }[] = [
  { v: 0, label: '北' },
  { v: 90, label: '东' },
  { v: 180, label: '南' },
  { v: 270, label: '西' }
];

export function FacadePage() {
  const { project, update } = useProject();
  const canvasRef = useRef<FacadeCanvasHandle>(null);
  const [drawMode, setDrawMode] = useState<'none' | 'polygon'>('none');
  const [gapMm, setGapMm] = useState(4);
  const [randCount, setRandCount] = useState(10);
  const [randSeed, setRandSeed] = useState(99);

  const geom = useMemo(() => (project ? buildGeometry(project.facade) : null), [project?.facade]);

  if (!project) return <div className="empty">请先在「项目」页创建或打开项目</div>;

  const setFacade = (patch: Partial<FacadeParams>) => {
    update((p) => ({ ...p, facade: { ...p.facade, ...patch }, simResult: undefined, interpretation: undefined }));
  };
  const f = project.facade;
  const material = MATERIAL_LIST.find((m) => m.id === f.finish)!;

  const onPolygonDrawn = (poly: Polygon) => {
    const defect: Defect = {
      id: 'def_' + Date.now().toString(36),
      polygon: poly,
      gapMm,
      createdAt: Date.now(),
      source: 'manual'
    };
    update((p) => ({ ...p, defects: [...p.defects, defect], simResult: undefined, interpretation: undefined }));
    setDrawMode('none');
    toast(`已添加手绘空鼓，面积 ${polygonArea(poly).toFixed(2)} m²`);
  };

  const addRandom = () => {
    const rng = mulberry32(randSeed);
    const fresh = randomDefects(f, randCount, rng, project.defects);
    update((p) => ({ ...p, defects: [...p.defects, ...fresh], simResult: undefined, interpretation: undefined }));
    toast(`随机生成 ${fresh.length} 处空鼓（种子 ${randSeed}）`);
    setRandSeed((s) => s + 1);
  };

  const removeDefect = (id: string) =>
    update((p) => ({ ...p, defects: p.defects.filter((d) => d.id !== id), simResult: undefined, interpretation: undefined }));

  return (
    <div>
      <Section title="立面参数（按楼层与窗洞参数化生成）">
        <div className="grid-3">
          <NumberInput label="楼层数" value={f.floors} min={1} max={120} onChange={(v) => setFacade({ floors: Math.round(v) })} />
          <NumberInput label="层高" value={f.floorHeight} step={0.1} min={2.4} unit="m" onChange={(v) => setFacade({ floorHeight: v })} />
          <NumberInput label="开间数" value={f.bays} min={1} max={20} onChange={(v) => setFacade({ bays: Math.round(v) })} />
          <NumberInput label="开间宽度" value={f.bayWidth} step={0.1} unit="m" onChange={(v) => setFacade({ bayWidth: v })} />
          <NumberInput label="左右边墙" value={f.marginX} step={0.1} unit="m" onChange={(v) => setFacade({ marginX: v })} />
          <NumberInput label="底部边墙" value={f.marginBottom} step={0.1} unit="m" onChange={(v) => setFacade({ marginBottom: v })} />
          <NumberInput label="顶部女儿墙" value={f.marginTop} step={0.1} unit="m" onChange={(v) => setFacade({ marginTop: v })} />
          <NumberInput label="窗宽" value={f.windowW} step={0.1} unit="m" onChange={(v) => setFacade({ windowW: v })} />
          <NumberInput label="窗高" value={f.windowH} step={0.1} unit="m" onChange={(v) => setFacade({ windowH: v })} />
          <NumberInput label="窗台高度" value={f.windowSill} step={0.1} unit="m" onChange={(v) => setFacade({ windowSill: v })} />
          <Field label="立面朝向">
            <select value={f.orientation} onChange={(e) => setFacade({ orientation: Number(e.target.value) as FacadeParams['orientation'] })}>
              {ORIENTATIONS.map((o) => <option key={o.v} value={o.v}>{o.label}（{o.v}°）</option>)}
            </select>
          </Field>
          <Field label="饰面材料">
            <select value={f.finish} onChange={(e) => setFacade({ finish: e.target.value as FacadeParams['finish'] })}>
              {MATERIAL_LIST.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
        </div>
        <div className="muted small" style={{ marginTop: 12 }}>
          立面尺寸 {geom?.widthM.toFixed(1)} m × {geom?.heightM.toFixed(1)} m，
          共 {geom?.windows.length} 个窗洞 · 材料太阳吸收率 {material.solarAbsorptivity}，
          发射率 {material.emissivity}，构造热阻 {material.layers.reduce((r, l) => r + l.thickness / l.k, 0).toFixed(3)} m²K/W
        </div>
      </Section>

      <Section
        title="立面预览与空鼓标注"
        extra={
          <div className="row">
            <label className="small muted">空气层厚度
              <select style={{ width: 90, marginLeft: 6 }} value={gapMm} onChange={(e) => setGapMm(Number(e.target.value))}>
                {material.gapOptions.map((g) => <option key={g} value={g}>{g} mm</option>)}
              </select>
            </label>
            <button className={drawMode === 'polygon' ? 'btn primary' : 'btn'} onClick={() => setDrawMode(drawMode === 'polygon' ? 'none' : 'polygon')}>
              {drawMode === 'polygon' ? '取消绘制' : '✎ 手动画空鼓'}
            </button>
            <label className="small muted">随机
              <input type="number" min={1} max={40} value={randCount} style={{ width: 64, margin: '0 6px' }}
                onChange={(e) => setRandCount(Math.max(1, Number(e.target.value)))} />处
            </label>
            <button className="btn" onClick={addRandom}>随机生成</button>
            <button className="btn danger" onClick={() => {
              if (confirm('清空全部空鼓标注？')) update((p) => ({ ...p, defects: [], simResult: undefined, interpretation: undefined }));
            }}>清空</button>
          </div>
        }
      >
        <FacadeCanvas
          ref={canvasRef}
          project={project}
          frame={null}
          mode="thermal"
          renderOpts={{ mode: 'thermal', center: 0, width: 1, deltaWidth: 2, paletteId: project.paletteId }}
          groundTruth={project.defects}
          drawMode={drawMode}
          onPolygonDrawn={onPolygonDrawn}
          height={560}
        />
        <div className="legend" style={{ marginTop: 10 }}>
          <span><i style={{ background: '#37e6ff' }} />空鼓区域（地面真值，青色虚线）</span>
          <span className="muted">提示：手绘多边形将自动避开窗洞检测，闭合后在下方表格可删除</span>
        </div>
      </Section>

      <Section title={`空鼓清单（${project.defects.length} 处）`}>
        {project.defects.length === 0 ? (
          <div className="muted small">暂无空鼓，可在上方手绘或随机生成</div>
        ) : (
          <table>
            <thead>
              <tr><th>#</th><th>来源</th><th>空气层厚度</th><th>面积 m²</th><th>顶点数</th><th></th></tr>
            </thead>
            <tbody>
              {project.defects.map((d, i) => (
                <tr key={d.id}>
                  <td>{i + 1}</td>
                  <td><span className={d.source === 'random' ? 'tag warn' : 'tag cyan'}>
                    {d.source === 'random' ? '随机' : d.source === 'manual' ? '手绘' : '检测'}
                  </span></td>
                  <td>{d.gapMm} mm</td>
                  <td>{polygonArea(d.polygon).toFixed(3)}</td>
                  <td>{d.polygon.points.length}</td>
                  <td><button className="btn sm danger" onClick={() => removeDefect(d.id)}>删除</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
