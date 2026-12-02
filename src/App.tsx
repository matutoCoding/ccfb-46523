import { useState } from 'react';
import { useProject } from './store/ProjectContext';
import { ProjectsPage } from './pages/ProjectsPage';
import { FacadePage } from './pages/FacadePage';
import { SimulationPage } from './pages/SimulationPage';
import { InterpretationPage } from './pages/InterpretationPage';
import { ImportPage } from './pages/ImportPage';
import { ReportPage } from './pages/ReportPage';

const TABS = [
  { id: 'projects', label: '项目' },
  { id: 'facade', label: '立面建模' },
  { id: 'sim', label: '仿真' },
  { id: 'interpret', label: '判读' },
  { id: 'import', label: '热像图' },
  { id: 'report', label: '报告' }
] as const;

type TabId = (typeof TABS)[number]['id'];

function Shell() {
  const [tab, setTab] = useState<TabId>('projects');
  const { projects, project, projectId, selectProject } = useProject();

  return (
    <div className="app">
      <header className="app-header">
        <h1>外墙红外热像仿真与空鼓判读系统</h1>
        <span className="sub">TypeScript + WebGL2 · 传热/伪彩自研 · IndexedDB 本地存储</span>
        <nav className="nav">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="app-body">
        <aside className="sidebar">
          <div className="small muted" style={{ marginBottom: 8 }}>项目（{projects.length}）</div>
          {projects.length === 0 && <div className="small muted">暂无项目，请前往「项目」页创建</div>}
          {projects.map((p) => (
            <div
              key={p.id}
              className={'proj-item' + (p.id === projectId ? ' active' : '')}
              onClick={() => selectProject(p.id)}
            >
              <div className="n">{p.name}</div>
              <div className="muted small" style={{ marginTop: 4 }}>
                {p.facade.floors} 层 · 空鼓 {p.defects.length} 处
                {p.simResult ? ' · 已仿真' : ''}
              </div>
            </div>
          ))}
          <div style={{ marginTop: 18 }} className="small muted">
            <div style={{ marginBottom: 6 }}>工作流程</div>
            <ol style={{ paddingLeft: 18, margin: 0, lineHeight: 2 }}>
              <li style={tab === 'projects' ? { color: 'var(--accent-2)' } : undefined}>创建/选择项目</li>
              <li style={tab === 'facade' ? { color: 'var(--accent-2)' } : undefined}>立面建模与空鼓标注</li>
              <li style={tab === 'sim' ? { color: 'var(--accent-2)' } : undefined}>气象设置与全天仿真</li>
              <li style={tab === 'interpret' ? { color: 'var(--accent-2)' } : undefined}>自动判读与人工确认</li>
              <li style={tab === 'import' ? { color: 'var(--accent-2)' } : undefined}>真实热像图叠加</li>
              <li style={tab === 'report' ? { color: 'var(--accent-2)' } : undefined}>导出标注图与报告</li>
            </ol>
          </div>
        </aside>
        <main className="main">
          {!project && tab !== 'projects' ? (
            <div className="empty">请先在「项目」页创建或打开一个项目</div>
          ) : (
            <>
              {tab === 'projects' && <ProjectsPage />}
              {tab === 'facade' && <FacadePage />}
              {tab === 'sim' && <SimulationPage />}
              {tab === 'interpret' && <InterpretationPage />}
              {tab === 'import' && <ImportPage />}
              {tab === 'report' && <ReportPage />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export function App() {
  return <Shell />;
}
