import { useRef, useState } from 'react';
import { useProject } from '../store/ProjectContext';
import { FacadeCanvas } from '../components/FacadeCanvas';
import { Section, toast } from '../components/ui';
import { generateSyntheticThermal } from '../physics/syntheticThermal';
import { buildGeometry } from '../physics/geometry';
import type { ThermalImage } from '../types';

export function ImportPage() {
  const { project, update } = useProject();
  const fileRef = useRef<HTMLInputElement>(null);
  const [opacity, setOpacity] = useState(0.7);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (!project) return <div className="empty">请先在「项目」页创建或打开项目</div>;
  const sim = project.simResult;
  const frame = sim?.frames[Math.min(12, sim.frames.length - 1)] ?? null;
  const selected = project.thermalImages.find((t) => t.id === selectedId) ?? null;
  const geom = buildGeometry(project.facade);

  const onFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const ti: ThermalImage = {
          id: 'img_' + Date.now().toString(36),
          name: file.name.replace(/\.[^.]+$/, ''),
          createdAt: Date.now(),
          dataUrl: reader.result as string,
          width: img.width,
          height: img.height,
          tMin: 0,
          tMax: 40,
          quad: [
            { x: 0, y: 0 }, { x: geom.widthM, y: 0 },
            { x: geom.widthM, y: geom.heightM }, { x: 0, y: geom.heightM }
          ],
          opacity
        };
        update((p) => ({ ...p, thermalImages: [...p.thermalImages, ti] }));
        setSelectedId(ti.id);
        toast(`已导入 ${file.name}（${img.width}×${img.height}），默认铺满立面，可拖拽四角对齐`);
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  };

  const genSynthetic = () => {
    const ti = generateSyntheticThermal(project);
    ti.opacity = opacity;
    update((p) => ({ ...p, thermalImages: [...p.thermalImages, ti] }));
    setSelectedId(ti.id);
    toast('已合成模拟无人机实拍红外图（含暖斑、噪声、暗角）');
  };

  const patchImage = (id: string, patch: Partial<ThermalImage>) =>
    update((p) => ({
      ...p,
      thermalImages: p.thermalImages.map((t) => (t.id === id ? { ...t, ...patch } : t))
    }));

  // 四角微调（米制偏移）
  const nudge = (corner: number, dx: number, dy: number) => {
    if (!selected) return;
    const quad = selected.quad.map((q, i) => (i === corner ? { x: q.x + dx, y: q.y + dy } : q));
    patchImage(selected.id, { quad });
  };

  return (
    <div>
      <Section title="真实红外热像图导入">
        <div className="row">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = '';
            }}
          />
          <button className="btn primary" onClick={() => fileRef.current?.click()}>导入热像图（PNG/JPG）</button>
          <button className="btn" onClick={genSynthetic}>生成模拟实拍图（测试用）</button>
          <label className="small muted">
            叠加透明度
            <input type="range" min={0.1} max={1} step={0.05} value={opacity} style={{ width: 140, margin: '0 8px' }}
              onChange={(e) => {
                const v = Number(e.target.value);
                setOpacity(v);
                if (selected) patchImage(selected.id, { opacity: v });
              }} />
            {Math.round(opacity * 100)}%
          </label>
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          导入的图片以四角映射叠加到米制立面上，可在下方逐角微调对齐；温度标定用于把图像灰度换算回物理温度。
        </p>
      </Section>

      <Section title={`图上叠加（${project.thermalImages.length} 张）`}>
        {project.thermalImages.length === 0 ? (
          <div className="empty">暂无热像图，可导入真实图片或生成模拟实拍图</div>
        ) : (
          <>
            <FacadeCanvas
              project={project}
              frame={frame}
              mode="thermal"
              renderOpts={{
                mode: 'thermal', center: project.windowCenter, width: project.windowWidth,
                deltaWidth: 2, paletteId: project.paletteId
              }}
              drawMode="none"
              showThermalImages
              height={600}
            />
            <table style={{ marginTop: 12 }}>
              <thead>
                <tr><th>名称</th><th>分辨率</th><th>温度标定 °C</th><th>透明度</th><th></th></tr>
              </thead>
              <tbody>
                {project.thermalImages.map((t) => (
                  <tr key={t.id} style={t.id === selectedId ? { background: 'rgba(61,165,255,.12)' } : undefined}>
                    <td><a style={{ color: 'var(--accent)', cursor: 'pointer' }} onClick={() => setSelectedId(t.id)}>{t.name}</a></td>
                    <td>{t.width}×{t.height}</td>
                    <td>
                      <input type="number" value={t.tMin} style={{ width: 70 }}
                        onChange={(e) => patchImage(t.id, { tMin: Number(e.target.value) })} />
                      <span className="muted"> ~ </span>
                      <input type="number" value={t.tMax} style={{ width: 70 }}
                        onChange={(e) => patchImage(t.id, { tMax: Number(e.target.value) })} />
                    </td>
                    <td>{Math.round(t.opacity * 100)}%</td>
                    <td>
                      <button className="btn sm danger"
                        onClick={() => {
                          update((p) => ({ ...p, thermalImages: p.thermalImages.filter((x) => x.id !== t.id) }));
                          if (selectedId === t.id) setSelectedId(null);
                        }}>移除</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {selected && (
              <div className="panel" style={{ background: 'var(--panel-2)', marginTop: 14, marginBottom: 0 }}>
                <h4 style={{ marginTop: 0 }}>四角对齐微调（步长 0.1 m / Shift 点击 0.5 m）</h4>
                <div className="grid-2">
                  {['左上', '右上', '右下', '左下'].map((label, i) => (
                    <div key={label} className="row">
                      <b style={{ minWidth: 44 }}>{label}</b>
                      <span className="small muted">({selected.quad[i].x.toFixed(1)}, {selected.quad[i].y.toFixed(1)}) m</span>
                      <button className="btn sm" onClick={(e) => nudge(i, -(e.shiftKey ? 0.5 : 0.1), 0)}>←</button>
                      <button className="btn sm" onClick={(e) => nudge(i, e.shiftKey ? 0.5 : 0.1, 0)}>→</button>
                      <button className="btn sm" onClick={(e) => nudge(i, 0, e.shiftKey ? 0.5 : 0.1)}>↑</button>
                      <button className="btn sm" onClick={(e) => nudge(i, 0, -(e.shiftKey ? 0.5 : 0.1))} onClickCapture={undefined}>↓</button>
                    </div>
                  ))}
                </div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn sm" onClick={() => patchImage(selected.id, {
                    quad: [
                      { x: 0, y: 0 }, { x: geom.widthM, y: 0 },
                      { x: geom.widthM, y: geom.heightM }, { x: 0, y: geom.heightM }
                    ]
                  })}>重置为铺满立面</button>
                </div>
              </div>
            )}
          </>
        )}
      </Section>
    </div>
  );
}
