import {
  createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode
} from 'react';
import type { Project } from '../types';
import { db } from './db';
import { createBlankProject, createDefaultProject } from './factory';

interface Ctx {
  projects: Project[];
  project: Project | null;
  projectId: string | null;
  selectProject: (id: string) => void;
  update: (patch: Partial<Project> | ((p: Project) => Project)) => void;
  newProject: () => Promise<string>;
  deleteProject: (id: string) => Promise<void>;
  loadDemo: () => Promise<string>;
  refresh: () => Promise<void>;
}

const ProjectCtx = createContext<Ctx | null>(null);

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const all = await db.all();
    all.sort((a, b) => b.updatedAt - a.updatedAt);
    setProjects(all);
    setProjectId((cur) => cur ?? (all[0]?.id ?? null));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const project = useMemo(
    () => projects.find((p) => p.id === projectId) ?? null,
    [projects, projectId]
  );

  const update = useCallback((patch: Partial<Project> | ((p: Project) => Project)) => {
    setProjects((prev) => {
      const next = prev.map((p) => {
        if (p.id !== projectId) return p;
        const merged = typeof patch === 'function' ? patch(p) : { ...p, ...patch };
        const saved = { ...merged, updatedAt: Date.now() };
        db.put(saved).catch((e) => console.error('持久化失败', e));
        return saved;
      });
      return next;
    });
  }, [projectId]);

  const newProject = useCallback(async () => {
    const p = createBlankProject();
    await db.put(p);
    await refresh();
    setProjectId(p.id);
    return p.id;
  }, [refresh]);

  const loadDemo = useCallback(async () => {
    const p = createDefaultProject();
    p.name = '测试楼·30层南立面（内置样例）';
    await db.put(p);
    await refresh();
    setProjectId(p.id);
    return p.id;
  }, [refresh]);

  const deleteProject = useCallback(async (id: string) => {
    await db.remove(id);
    if (id === projectId) setProjectId(null);
    await refresh();
  }, [projectId, refresh]);

  const value: Ctx = {
    projects, project, projectId,
    selectProject: setProjectId,
    update, newProject, deleteProject, loadDemo, refresh
  };
  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}

export function useProject(): Ctx {
  const ctx = useContext(ProjectCtx);
  if (!ctx) throw new Error('useProject 必须在 ProjectProvider 内使用');
  return ctx;
}
