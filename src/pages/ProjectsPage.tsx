import { useProject } from '../store/ProjectContext';
import { toast } from '../components/ui';

export function ProjectsPage() {
  const { projects, projectId, selectProject, newProject, deleteProject, loadDemo } = useProject();

  return (
    <div>
      <div className="panel">
        <h3>检测项目</h3>
        <p className="muted small" style={{ marginTop: -4 }}>
          项目数据（立面参数、空鼓标注、仿真结果、判读结果、热像图）全部保存在浏览器 IndexedDB，关闭页面不丢失。
        </p>
        <div className="row">
          <button className="btn primary" onClick={async () => { await newProject(); toast('已创建空白项目'); }}>
            ＋ 新建项目
          </button>
          <button className="btn" onClick={async () => { await loadDemo(); toast('已生成 30 层测试楼样例（含 24 处随机空鼓）'); }}>
            载入 30 层测试楼样例
          </button>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="empty">暂无项目，点击上方按钮新建或载入测试样例</div>
      ) : (
        <div className="panel">
          <h3>项目列表（{projects.length}）</h3>
          {projects.map((p) => (
            <div key={p.id} className={'proj-item' + (p.id === projectId ? ' active' : '')} onClick={() => selectProject(p.id)}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <div>
                  <div className="n">{p.name}</div>
                  <div className="muted small" style={{ marginTop: 4 }}>
                    {p.address || '未填写地址'} · {p.facade.floors} 层 · {p.facade.bays} 开间 ·
                    更新于 {new Date(p.updatedAt).toLocaleString('zh-CN')}
                  </div>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className="tag cyan">空鼓 {p.defects.length}</span>
                    <span className={p.simResult ? 'tag ok' : 'tag'}>{p.simResult ? '已仿真' : '未仿真'}</span>
                    <span className={p.interpretation ? 'tag warn' : 'tag'}>
                      {p.interpretation ? `判读 ${p.interpretation.detections.length} 处` : '未判读'}
                    </span>
                    <span className="tag">热像图 {p.thermalImages.length}</span>
                  </div>
                </div>
                <div className="row" onClick={(e) => e.stopPropagation()}>
                  <button className="btn sm" onClick={() => selectProject(p.id)}>打开</button>
                  <button
                    className="btn sm danger"
                    onClick={async () => {
                      if (confirm(`确定删除项目「${p.name}」？该操作不可恢复。`)) {
                        await deleteProject(p.id);
                        toast('项目已删除');
                      }
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
