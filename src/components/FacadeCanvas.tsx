import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState
} from 'react';
import type { Defect, Detection, Polygon, Project, SimFrame, ThermalImage } from '../types';
import { ThermalRenderer, type RenderMode, type RenderOptions } from '../webgl/renderer';
import { fitView, mToPx, pxToM, viewportRect, type ViewTransform } from '../webgl/viewTransform';
import { buildGeometry } from '../physics/geometry';

export interface FacadeCanvasHandle {
  exportPNG: () => string;
}

interface Props {
  project: Project;
  frame: SimFrame | null;
  mode: RenderMode;
  renderOpts: RenderOptions;
  groundTruth?: Defect[];
  detections?: Detection[];
  drawMode: 'none' | 'polygon';
  onPolygonDrawn?: (poly: Polygon) => void;
  showThermalImages?: boolean;
  probe?: boolean;
  height?: number;
}

interface HoverInfo {
  px: number;
  py: number;
  x: number;
  y: number;
  temp: number | null;
  dT: number | null;
}

export const FacadeCanvas = forwardRef<FacadeCanvasHandle, Props>(function FacadeCanvas(props, ref) {
  const {
    project, frame, mode, renderOpts, groundTruth, detections,
    drawMode, onPolygonDrawn, showThermalImages, probe, height = 620
  } = props;

  const wrapRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const ovCanvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<ThermalRenderer | null>(null);
  const viewRef = useRef<ViewTransform | null>(null);
  const [size, setSize] = useState({ w: 900, h: height });
  const [draft, setDraft] = useState<{ x: number; y: number }[]>([]);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const imageCache = useRef<Map<string, HTMLImageElement>>(new Map());

  const geom = useMemo(() => buildGeometry(project.facade), [project.facade]);

  // 尺寸自适应
  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => {
      setSize({ w: Math.max(320, el.clientWidth), h: height });
    });
    ro.observe(el);
    setSize({ w: Math.max(320, el.clientWidth), h: height });
    return () => ro.disconnect();
  }, [height]);

  // 初始化渲染器
  useEffect(() => {
    try {
      rendererRef.current = new ThermalRenderer(glCanvasRef.current!);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const view = useMemo(
    () => fitView(size.w, size.h, geom.widthM, geom.heightM),
    [size.w, size.h, geom.widthM, geom.heightM]
  );
  viewRef.current = view;

  // WebGL 渲染（需要仿真结果的网格与掩膜）
  const solidMask = project.simResult?.solidMask;
  const grid = project.simResult ? { nx: project.simResult.nx, ny: project.simResult.ny } : null;
  useEffect(() => {
    const r = rendererRef.current;
    if (!r || !frame || !solidMask || !grid) return;
    const vp = viewportRect(view, geom.widthM, geom.heightM, dpr);
    r.render(mode === 'delta' ? frame.dT : frame.temp, solidMask, grid.nx, grid.ny, renderOpts, vp);
  }, [frame, mode, renderOpts, view, geom, dpr, solidMask, grid]);

  // 预热热像图
  useEffect(() => {
    if (!showThermalImages) return;
    for (const img of project.thermalImages) {
      if (!imageCache.current.has(img.id)) {
        const el = new Image();
        el.src = img.dataUrl;
        imageCache.current.set(img.id, el);
      }
    }
  }, [project.thermalImages, showThermalImages]);

  // 2D 叠加层
  useEffect(() => {
    const cv = ovCanvasRef.current!;
    const ctx = cv.getContext('2d')!;
    ctx.clearRect(0, 0, cv.width, cv.height);
    const v = view;

    // 无仿真结果时绘制建筑示意（墙体 + 窗洞）
    if (!frame) {
      const [px0, pyTop] = mToPx(v, 0, geom.heightM);
      const [px1, pyBot] = mToPx(v, geom.widthM, 0);
      ctx.fillStyle = '#22304a';
      ctx.fillRect(px0, pyTop, px1 - px0, pyBot - pyTop);
      ctx.fillStyle = '#0d1626';
      for (const w of geom.windows) {
        const [wx0, wy0] = mToPx(v, w.x0, w.y1);
        const [wx1, wy1] = mToPx(v, w.x1, w.y0);
        ctx.fillRect(wx0, wy0, wx1 - wx0, wy1 - wy0);
      }
      ctx.strokeStyle = 'rgba(255,255,255,.55)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px0, pyTop, px1 - px0, pyBot - pyTop);
    }
    // 真实热像图（仿射叠加）
    if (showThermalImages) {
      for (const ti of project.thermalImages) {
        const el = imageCache.current.get(ti.id);
        if (!el || !el.complete) continue;
        const [px0, py0] = mToPx(v, ti.quad[0].x, ti.quad[0].y);
        const [px1, py1] = mToPx(v, ti.quad[1].x, ti.quad[1].y);
        const [px3, py3] = mToPx(v, ti.quad[3].x, ti.quad[3].y);
        ctx.save();
        ctx.globalAlpha = ti.opacity;
        const a = (px1 - px0) / ti.width;
        const b = (py1 - py0) / ti.width;
        const c = (px3 - px0) / ti.height;
        const d = (py3 - py0) / ti.height;
        ctx.setTransform(new DOMMatrix([a, b, c, d, px0, py0]).multiply(new DOMMatrix().scale(dpr, dpr)));
        ctx.drawImage(el, 0, 0);
        ctx.restore();
      }
    }

    // 立面轮廓 + 楼层线
    const [x0, yTop] = mToPx(v, 0, geom.heightM);
    const [x1, yBot] = mToPx(v, geom.widthM, 0);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x0, yTop, x1 - x0, yBot - yTop);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1;
    for (let f = 1; f < project.facade.floors; f++) {
      const y = project.facade.marginBottom + f * project.facade.floorHeight;
      const [, py] = mToPx(v, 0, y);
      ctx.beginPath();
      ctx.moveTo(x0, py);
      ctx.lineTo(x1, py);
      ctx.stroke();
    }

    const trace = (poly: Polygon, color: string, fill: string, width: number, dash: number[] = []) => {
      if (poly.points.length < 2) return;
      ctx.save();
      ctx.setLineDash(dash);
      ctx.beginPath();
      poly.points.forEach((p, i) => {
        const [px, py] = mToPx(v, p.x, p.y);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
      ctx.restore();
    };

    // 地面真值空鼓
    if (groundTruth) {
      for (const d of groundTruth) {
        trace(d.polygon, '#37e6ff', 'rgba(55,230,255,0.10)', 1.4, [5, 4]);
      }
    }
    // 检测结果
    if (detections) {
      for (const d of detections) {
        const color = d.status === 'confirmed' ? '#35e07a' : d.status === 'rejected' ? '#ff5c5c' : '#ffd23c';
        trace(d.polygon, color, color === '#ffd23c' ? 'rgba(255,210,60,0.12)' : 'rgba(53,224,122,0.10)', 1.6);
      }
    }
    // 手绘草稿
    if (draft.length) {
      ctx.beginPath();
      draft.forEach((p, i) => {
        const [px, py] = mToPx(v, p.x, p.y);
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      });
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const p of draft) {
        const [px, py] = mToPx(v, p.x, p.y);
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
      }
    }

    // 比例尺
    const scaleM = view.scale >= 40 ? 1 : view.scale >= 18 ? 2 : 5;
    const sw = scaleM * view.scale;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0 + 8, yBot - 10);
    ctx.lineTo(x0 + 8 + sw, yBot - 10);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '12px system-ui';
    ctx.fillText(`${scaleM} m`, x0 + 8, yBot - 16);
  });

  const toM = useCallback((e: React.MouseEvent) => {
    const rect = ovCanvasRef.current!.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    return { px, py, m: pxToM(viewRef.current!, px, py) };
  }, []);

  const onClick = (e: React.MouseEvent) => {
    if (drawMode !== 'polygon') return;
    const { m } = toM(e);
    if (m.x < 0 || m.y < 0 || m.x > geom.widthM || m.y > geom.heightM) return;
    setDraft((d) => [...d, m]);
  };
  const onDouble = () => {
    if (drawMode === 'polygon' && draft.length >= 3) {
      onPolygonDrawn?.({ points: draft });
      setDraft([]);
    }
  };
  const onMove = (e: React.MouseEvent) => {
    const { px, py, m } = toM(e);
    if (probe && frame && project.simResult) {
      const r = project.simResult;
      const i = Math.round(m.x / r.dx);
      const j = Math.round(m.y / r.dx);
      if (i >= 0 && i < r.nx && j >= 0 && j < r.ny) {
        const idx = j * r.nx + i;
        setHover({
          px, py, x: m.x, y: m.y,
          temp: r.solidMask[idx] ? frame.temp[idx] : null,
          dT: r.solidMask[idx] ? frame.dT[idx] : null
        });
        return;
      }
    }
    setHover(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDraft([]);
      if (e.key === 'Enter' && draft.length >= 3) {
        onPolygonDrawn?.({ points: draft });
        setDraft([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, onPolygonDrawn]);

  useImperativeHandle(ref, () => ({
    exportPNG: () => {
      const out = document.createElement('canvas');
      out.width = glCanvasRef.current!.width;
      out.height = glCanvasRef.current!.height;
      const ctx = out.getContext('2d')!;
      ctx.drawImage(glCanvasRef.current!, 0, 0);
      ctx.drawImage(ovCanvasRef.current!, 0, 0);
      return out.toDataURL('image/png');
    }
  }));

  return (
    <div ref={wrapRef} className="canvas-wrap" style={{ height }}>
      <canvas
        ref={glCanvasRef}
        width={size.w * dpr}
        height={size.h * dpr}
        style={{ width: size.w, height: size.h }}
      />
      <canvas
        ref={ovCanvasRef}
        width={size.w * dpr}
        height={size.h * dpr}
        style={{ width: size.w, height: size.h }}
        onClick={onClick}
        onDoubleClick={onDouble}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
        className={drawMode === 'polygon' ? 'draw-active' : undefined}
      />
      {hover && hover.temp !== null && (
        <div className="probe-tip" style={{ left: hover.px + 14, top: hover.py + 14 }}>
          <div>坐标 ({hover.x.toFixed(2)}, {hover.y.toFixed(2)}) m</div>
          <div>表面温度 <b>{hover.temp!.toFixed(2)} °C</b></div>
          <div>温差 ΔT <b style={{ color: (hover.dT ?? 0) >= 0 ? '#ff9a6c' : '#7cc4ff' }}>
            {(hover.dT ?? 0) >= 0 ? '+' : ''}{(hover.dT ?? 0).toFixed(2)} K
          </b></div>
        </div>
      )}
      {drawMode === 'polygon' && (
        <div className="draw-hint">
          单击添加顶点 · 双击或回车闭合多边形 · Esc 取消（已添加 {draft.length} 点）
        </div>
      )}
    </div>
  );
});
