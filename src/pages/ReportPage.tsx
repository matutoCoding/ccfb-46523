import { useMemo, useRef, useState } from 'react';
import { useProject } from '../store/ProjectContext';
import { FacadeCanvas, type FacadeCanvasHandle } from '../components/FacadeCanvas';
import { Section, fmtHour, toast } from '../components/ui';
import { MATERIALS } from '../physics/materials';

export function ReportPage() {
  const { project } = useProject();
  const canvasRef = useRef<FacadeCanvasHandle>(null);
  const [includeTruth, setIncludeTruth] = useState(false);

  const sim = project?.simResult;
  const interp = project?.interpretation;
  const frame = useMemo(() => {
    if (!sim) return null;
    const target = interp?.frameHour ?? sim.bestWindow.startHour;
    return sim.frames.reduce((a, b) => (Math.abs(b.hour - target) < Math.abs(a.hour - target) ? b : a));
  }, [sim, interp?.frameHour]);

  if (!project) return <div className="empty">请先在「项目」页创建或打开项目</div>;
  if (!sim || !frame) return <div className="empty">请先完成仿真</div>;

  const v = interp?.validation;
  const mat = MATERIALS[project.facade.finish];
  const finalDets = interp?.detections.filter((d) => d.status !== 'rejected') ?? [];
  const totalArea = finalDets.reduce((s, d) => s + d.areaM2, 0);
  const wallArea = sim.widthM * sim.heightM;

  const download = (name: string, url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
  };

  const exportImage = () => {
    const url = canvasRef.current?.exportPNG();
    if (!url) return;
    download(`${project.name}_标注立面图_${fmtHour(frame.hour).replace(':', '')}.png`, url);
    toast('标注立面图已导出');
  };

  const buildReport = () => {
    const rows = finalDets
      .map((d, i) => {
        const cx = d.polygon.points.reduce((s, p) => s + p.x, 0) / d.polygon.points.length;
        const cy = d.polygon.points.reduce((s, p) => s + p.y, 0) / d.polygon.points.length;
        const floor = Math.floor((cy - project.facade.marginBottom) / project.facade.floorHeight) + 1;
        return `${i + 1}\t${d.status === 'confirmed' ? '已确认' : '候选'}\t${floor}\t${cx.toFixed(2)}\t${cy.toFixed(2)}\t${d.areaM2.toFixed(3)}\t${d.meanDT.toFixed(2)}\t${d.maxDT.toFixed(2)}\t${(d.confidence * 100).toFixed(0)}%`;
      })
      .join('\n');
    const content = `# 外墙饰面砖空鼓红外检测报告

## 一、工程概况
- 项目名称：${project.name}
- 工程地址：${project.address || '（未填写）'}
- 立面尺寸：${sim.widthM.toFixed(1)} m × ${sim.heightM.toFixed(1)} m（${project.facade.floors} 层 × ${project.facade.bays} 开间，窗洞 ${sim.nx ? '' : ''}${project.facade.floors * project.facade.bays} 个）
- 饰面材料：${mat.label}（太阳吸收率 ${mat.solarAbsorptivity}，发射率 ${mat.emissivity}）
- 立面朝向：${({ 0: '北', 90: '东', 180: '南', 270: '西' } as Record<number, string>)[project.facade.orientation]}向

## 二、检测条件
- 检测日期（仿真气象日）：${project.weather.date}，纬度 ${project.weather.lat}°
- 气温 ${project.weather.ambientMin}~${project.weather.ambientMax} °C，风速 ${project.weather.windSpeed} m/s，云量 ${project.weather.cloudCover}
- 红外相机噪声等效温差 NETD：${project.sim.cameraNoiseK} K
- 推荐拍摄时段：${fmtHour(sim.bestWindow.startHour)}–${fmtHour(sim.bestWindow.endHour)}
  ${sim.bestWindow.reason}
- 实际判读时刻：${fmtHour(frame.hour)}
- 空鼓 p95 温差峰值：${sim.metrics.peakDeltaT.toFixed(2)} K（${fmtHour(sim.metrics.peakHour)}）

## 三、判读方法
1. 一维多层墙体非稳态导热仿真（后向欧拉隐式格式，时间步 ${project.sim.dtMin} min，网格 ${sim.dx.toFixed(2)} m）；
2. 推荐窗口内 3 帧时间平均抑制相机噪声；迭代修剪均值（0.5m 窗，离群剔除 0.4K）估计局部背景；
3. 温差判据取阈值 ${interp?.thresholdK ?? 0.3} K 与全帧 6×MAD 噪声地板的较大值；
4. 8 邻域连通域提取，最小面积 ${interp?.minAreaM2 ?? 0.015} m²，轮廓 RDP 简化；
5. 人工逐项确认/驳回。

## 四、检测结果
- 最终判定疑似空鼓区域：${finalDets.length} 处，合计面积 ${totalArea.toFixed(2)} m²，占墙面 ${(totalArea / wallArea * 100).toFixed(2)}%
${v ? `- 仿真验证：真值 ${v.groundTruthCount} 处，漏检 ${v.falseRejectCount} 处，漏检率 ${(v.missRate * 100).toFixed(1)}%（限值 5%），误报面积占比 ${(v.falseAlarmRate * 100).toFixed(1)}%` : ''}

### 区域明细（序号 状态 楼层 中心x/m 中心y/m 面积/m² 平均ΔT/K 最大ΔT/K 置信度）
序号\t状态\t楼层\t中心x\t中心y\t面积\t平均ΔT\t最大ΔT\t置信度
${rows}

## 五、结论与建议
- 上述区域存在饰面砖与基层粘结缺陷（空鼓）红外热异常特征，建议结合敲击复验；
- 对平均 ΔT ≥ 1 K 或面积 ≥ 0.5 m² 的区域优先安排排险，防止饰面砖脱落伤人损物；
- 复测应在推荐时段、无直射日照、墙面干燥条件下进行。

报告生成时间：${new Date().toLocaleString('zh-CN')}
`;
    return content;
  };

  const exportReport = () => {
    const blob = new Blob([buildReport()], { type: 'text/markdown;charset=utf-8' });
    download(`${project.name}_空鼓检测报告.md`, URL.createObjectURL(blob));
    toast('统计报告已导出（Markdown）');
  };

  const exportCSV = () => {
    const head = '序号,状态,楼层,中心x(m),中心y(m),面积(m2),平均dT(K),最大dT(K),置信度\n';
    const body = finalDets.map((d, i) => {
      const cx = d.polygon.points.reduce((s, p) => s + p.x, 0) / d.polygon.points.length;
      const cy = d.polygon.points.reduce((s, p) => s + p.y, 0) / d.polygon.points.length;
      const floor = Math.floor((cy - project.facade.marginBottom) / project.facade.floorHeight) + 1;
      return [i + 1, d.status, floor, cx.toFixed(2), cy.toFixed(2), d.areaM2.toFixed(3), d.meanDT.toFixed(2), d.maxDT.toFixed(2), (d.confidence * 100).toFixed(0) + '%'].join(',');
    }).join('\n');
    const blob = new Blob(['﻿' + head + body], { type: 'text/csv;charset=utf-8' });
    download(`${project.name}_空鼓明细.csv`, URL.createObjectURL(blob));
    toast('CSV 明细已导出');
  };

  return (
    <div>
      <Section
        title="带标注立面图"
        extra={
          <div className="row">
            <label className="small muted">
              <input type="checkbox" style={{ width: 'auto', marginRight: 6 }} checked={includeTruth}
                onChange={(e) => setIncludeTruth(e.target.checked)} />
              同时导出真值轮廓（仅仿真验证用）
            </label>
            <button className="btn primary" onClick={exportImage} disabled={!interp}>导出 PNG 标注图</button>
          </div>
        }
      >
        <FacadeCanvas
          ref={canvasRef}
          project={project}
          frame={frame}
          mode="thermal"
          renderOpts={{
            mode: 'thermal', center: project.windowCenter, width: project.windowWidth,
            deltaWidth: 2, paletteId: project.paletteId
          }}
          groundTruth={includeTruth ? project.defects : undefined}
          detections={interp?.detections}
          drawMode="none"
          height={600}
        />
      </Section>

      <Section title="报告摘要与导出">
        <div className="stat-cards">
          <div className="stat"><div className="v">{finalDets.length}</div><div className="l">最终判定区域（已驳回除外）</div></div>
          <div className="stat"><div className="v">{totalArea.toFixed(2)} m²</div><div className="l">空鼓面积合计</div></div>
          <div className="stat"><div className="v">{(totalArea / wallArea * 100).toFixed(2)}%</div><div className="l">占墙面比例</div></div>
          <div className="stat">
            <div className={'v ' + (v && v.missRate < 0.05 ? 'good' : '')}>{v ? (v.missRate * 100).toFixed(1) + '%' : '—'}</div>
            <div className="l">漏检率（限值 5%）</div>
          </div>
        </div>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn primary" onClick={exportReport}>导出检测报告（Markdown）</button>
          <button className="btn" onClick={exportCSV} disabled={!interp}>导出区域明细（CSV）</button>
        </div>
      </Section>

      <Section title="报告预览">
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12.5, color: 'var(--text)', margin: 0, fontFamily: 'inherit' }}>
          {buildReport()}
        </pre>
      </Section>
    </div>
  );
}
