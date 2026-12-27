'use client';

import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileJson2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Plus,
  Presentation,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { PROJECT_SECTIONS, projectKeyFromPath } from '@/lib/artifacts';
import type { WorkspaceFile } from '@/types';

interface FileExplorerProps {
  className?: string;
}

const SECTION_META: Record<string, { label: string; icon: React.ReactNode; accent: string }> = {
  presentaciones: { label: 'Presentaciones', icon: <Presentation size={13} className="text-fuchsia-300" />, accent: 'text-fuchsia-200' },
  documentos: { label: 'Documentos', icon: <FileText size={13} className="text-sky-300" />, accent: 'text-sky-200' },
  'hojas-calculo': { label: 'Hojas de cálculo', icon: <FileSpreadsheet size={13} className="text-emerald-300" />, accent: 'text-emerald-200' },
  web: { label: 'Páginas web', icon: <Globe size={13} className="text-cyan-300" />, accent: 'text-cyan-200' },
};

const SECTION_ORDER = ['presentaciones', 'documentos', 'hojas-calculo', 'web'] as const;

function getFileIcon(file: WorkspaceFile) {
  const extension = file.path.split('.').pop()?.toLowerCase();
  if (file.artifactKind === 'pptx') return <Presentation size={13} className="shrink-0 text-fuchsia-300" />;
  if (file.artifactKind === 'xlsx') return <FileSpreadsheet size={13} className="shrink-0 text-emerald-300" />;
  if (file.artifactKind === 'web') return <Globe size={13} className="shrink-0 text-cyan-300" />;
  if (file.artifactKind === 'pdf') return <FileText size={13} className="shrink-0 text-rose-300" />;
  if (file.artifactKind === 'docx') return <FileText size={13} className="shrink-0 text-blue-300" />;
  if (extension === 'json') return <FileJson2 size={13} className="shrink-0 text-amber-300" />;
  if (['tsx', 'ts', 'jsx', 'js', 'css', 'html'].includes(extension ?? '')) {
    return <FileCode2 size={13} className="shrink-0 text-sky-300" />;
  }
  if (['md', 'txt'].includes(extension ?? '')) return <FileText size={13} className="shrink-0 text-slate-400" />;
  return <FileText size={13} className="shrink-0 text-slate-500" />;
}

function kindBadge(file: WorkspaceFile): string {
  if (file.artifactKind === 'pptx') return 'PPTX';
  if (file.artifactKind === 'xlsx') return 'XLSX';
  if (file.artifactKind === 'docx') return 'DOCX';
  if (file.artifactKind === 'pdf') return 'PDF';
  if (file.artifactKind === 'web') return 'WEB';
  if (file.artifactKind === 'markdown') return 'MD';
  return '';
}

/** Nombre legible del proyecto: primer título del contenido o slug con espacios. */
function projectLabel(files: WorkspaceFile[], slug: string): string {
  for (const file of files) {
    if (file.artifactKind === 'web') {
      const title = file.content.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, ' ').trim();
      if (title) return title.slice(0, 42);
    } else {
      const heading = file.content.match(/^#\s+(.+)$/m)?.[1]?.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
      if (heading) return heading.slice(0, 42);
    }
  }
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()).slice(0, 42);
}

interface ProjectGroup {
  key: string;
  section: string;
  slug: string;
  label: string;
  files: WorkspaceFile[];
  updatedAt: number;
}

interface LegacyFolderNode {
  name: string;
  path: string;
  files: WorkspaceFile[];
  children: LegacyFolderNode[];
}

function buildLegacyTree(files: WorkspaceFile[]): LegacyFolderNode[] {
  const root: LegacyFolderNode = { name: '', path: '', files: [], children: [] };
  for (const file of files) {
    const parts = file.path.replace(/\\/g, '/').split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, index) => {
      const isFile = index === parts.length - 1;
      if (isFile) {
        node.files.push(file);
        return;
      }
      const path = parts.slice(0, index + 1).join('/');
      let child = node.children.find((entry) => entry.path === path);
      if (!child) {
        child = { name: part, path, files: [], children: [] };
        node.children.push(child);
      }
      node = child;
    });
  }
  const sort = (node: LegacyFolderNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.path.localeCompare(b.path));
    node.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

export function FileExplorer({ className }: FileExplorerProps) {
  const workspaceFiles = useAppStore((state) => state.workspaceFiles);
  const activeWorkspaceFile = useAppStore((state) => state.activeWorkspaceFile);
  const setActiveWorkspaceFile = useAppStore((state) => state.setActiveWorkspaceFile);
  const setWorkspaceFiles = useAppStore((state) => state.setWorkspaceFiles);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const { projectsBySection, looseFiles, legacyTree } = useMemo(() => {
    const grouped = new Map<string, ProjectGroup>();
    const loose: WorkspaceFile[] = [];
    for (const file of workspaceFiles) {
      const normalized = file.path.replace(/\\/g, '/');
      const parts = normalized.split('/').filter(Boolean);
      const section = parts[0];
      if ((PROJECT_SECTIONS as readonly string[]).includes(section) && parts.length >= 2) {
        const key = projectKeyFromPath(normalized) || `${section}/${parts[1].replace(/\.[^.]+$/, '')}`;
        const slug = key.split('/')[1] ?? parts[1];
        let group = grouped.get(key);
        if (!group) {
          group = { key, section, slug, label: '', files: [], updatedAt: 0 };
          grouped.set(key, group);
        }
        group.files.push(file);
        group.updatedAt = Math.max(group.updatedAt, file.updatedAt ?? 0);
      } else {
        loose.push(file);
      }
    }
    const bySection = new Map<string, ProjectGroup[]>();
    grouped.forEach((group) => {
      group.files.sort((a, b) => a.path.localeCompare(b.path));
      group.label = projectLabel(group.files, group.slug);
      const list = bySection.get(group.section) ?? [];
      list.push(group);
      bySection.set(group.section, list);
    });
    bySection.forEach((list) => list.sort((a, b) => b.updatedAt - a.updatedAt));
    return { projectsBySection: bySection, looseFiles: loose, legacyTree: buildLegacyTree(loose) };
  }, [workspaceFiles]);

  const activeFile = workspaceFiles.find((file) => file.id === activeWorkspaceFile);
  const activeProjectKey = activeFile ? projectKeyFromPath(activeFile.path) : '';

  const toggle = (key: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const createNewFile = () => {
    const existingPaths = new Set(workspaceFiles.map((file) => file.path));
    let index = 1;
    let path = 'src/components/Component.tsx';
    while (existingPaths.has(path)) {
      index += 1;
      path = `src/components/Component${index}.tsx`;
    }
    const now = Date.now();
    const file: WorkspaceFile = {
      id: crypto.randomUUID(),
      path,
      content: `export function Component() {\n  return <main>Hello, Yosseling</main>;\n}\n`,
      language: 'tsx',
      type: 'component',
      isModified: true,
      createdAt: now,
      updatedAt: now,
    };
    setWorkspaceFiles([...workspaceFiles, file]);
    setActiveWorkspaceFile(file.id);
  };

  const deleteFile = (fileId: string) => {
    const nextFiles = workspaceFiles.filter((file) => file.id !== fileId);
    setWorkspaceFiles(nextFiles);
    if (activeWorkspaceFile === fileId) setActiveWorkspaceFile(nextFiles[0]?.id ?? null);
  };

  const renderFileRow = (file: WorkspaceFile, depth: number, displayName: string) => {
    const isActive = file.id === activeWorkspaceFile;
    const badge = kindBadge(file);
    return (
      <div
        key={file.id}
        className={cn(
          'group/file flex h-7 items-center gap-1 border-l-2 pr-1.5 transition-colors',
          isActive
            ? 'border-violet-400 bg-violet-500/10 text-violet-100'
            : 'border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200',
        )}
        style={{ paddingLeft: 10 + depth * 12 }}
      >
        <button
          type="button"
          onClick={() => setActiveWorkspaceFile(file.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded text-left outline-none focus-visible:ring-1 focus-visible:ring-violet-400"
          title={file.path}
          aria-current={isActive ? 'true' : undefined}
        >
          {getFileIcon(file)}
          <span className="truncate text-[11px]">{displayName}</span>
          {badge && (
            <span className="ml-auto shrink-0 rounded border border-white/10 bg-white/[0.04] px-1 py-px font-mono text-[8px] leading-tight text-slate-500">
              {badge}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => deleteFile(file.id)}
          aria-label={`Eliminar ${file.path}`}
          title="Eliminar archivo"
          className="rounded p-1 text-slate-600 opacity-0 transition hover:bg-red-500/10 hover:text-red-300 focus-visible:opacity-100 group-hover/file:opacity-100"
        >
          <Trash2 size={11} />
        </button>
      </div>
    );
  };

  const renderLegacyNode = (node: LegacyFolderNode, depth: number): React.ReactNode => {
    const key = `legacy:${node.path}`;
    const isCollapsed = collapsed.has(key);
    return (
      <div key={key}>
        <button
          type="button"
          onClick={() => toggle(key)}
          className="flex h-7 w-full items-center gap-1.5 pr-2 text-left text-[11px] text-slate-400 transition-colors hover:bg-white/[0.04]"
          style={{ paddingLeft: 8 + depth * 12 }}
          aria-expanded={!isCollapsed}
        >
          {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          {isCollapsed ? <Folder size={13} className="shrink-0 text-slate-500" /> : <FolderOpen size={13} className="shrink-0 text-slate-500" />}
          <span className="truncate">{node.name}</span>
        </button>
        {!isCollapsed && (
          <>
            {node.children.map((child) => renderLegacyNode(child, depth + 1))}
            {node.files.map((file) => renderFileRow(file, depth + 1, file.path.split('/').pop() ?? file.path))}
          </>
        )}
      </div>
    );
  };

  return (
    <div className={cn('flex h-full min-h-0 flex-col bg-[#101117] text-slate-300', className)}>
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] px-3">
        <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">Proyectos</span>
        <button
          type="button"
          onClick={createNewFile}
          aria-label="Crear archivo de código"
          title="Nuevo archivo de código"
          className="rounded p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Plus size={13} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {SECTION_ORDER.map((section) => {
          const projects = projectsBySection.get(section) ?? [];
          if (projects.length === 0) return null;
          const meta = SECTION_META[section];
          const sectionKey = `section:${section}`;
          const sectionCollapsed = collapsed.has(sectionKey);
          return (
            <div key={section} className="mb-1">
              <button
                type="button"
                onClick={() => toggle(sectionKey)}
                aria-expanded={!sectionCollapsed}
                className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-slate-200"
              >
                {sectionCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                {meta.icon}
                <span className={meta.accent}>{meta.label}</span>
                <span className="ml-auto rounded-full bg-white/[0.05] px-1.5 py-px font-mono text-[9px] text-slate-500">{projects.length}</span>
              </button>
              {!sectionCollapsed && projects.map((project) => {
                const projectKey = `project:${project.key}`;
                const projectCollapsed = collapsed.has(projectKey);
                const isActiveProject = project.key === activeProjectKey;
                const mainFile = project.files.find((file) => file.id === activeWorkspaceFile) ?? project.files[0];
                return (
                  <div key={project.key} className="mb-0.5">
                    <div
                      className={cn(
                        'group/project flex h-8 items-center gap-1 border-l-2 pr-1 transition-colors',
                        isActiveProject
                          ? 'border-violet-400 bg-violet-500/[0.08]'
                          : 'border-transparent hover:bg-white/[0.035]',
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggle(projectKey)}
                        aria-label={projectCollapsed ? `Expandir ${project.label}` : `Contraer ${project.label}`}
                        aria-expanded={!projectCollapsed}
                        className="flex h-full w-5 shrink-0 items-center justify-center pl-1 text-slate-500 hover:text-slate-200"
                      >
                        {projectCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => mainFile && setActiveWorkspaceFile(mainFile.id)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-violet-400"
                        title={`${project.label} · ${project.key}`}
                      >
                        <Folder size={13} className={cn('shrink-0', isActiveProject ? 'text-violet-300' : 'text-slate-500')} />
                        <span className={cn('truncate text-[11px]', isActiveProject ? 'font-medium text-violet-100' : 'text-slate-300')}>
                          {project.label}
                        </span>
                      </button>
                    </div>
                    {!projectCollapsed && project.files.map((file) => {
                      const fileName = file.path.split('/').pop() ?? file.path;
                      return renderFileRow(file, 1, fileName);
                    })}
                  </div>
                );
              })}
            </div>
          );
        })}

        {looseFiles.length > 0 && (
          <div className="mt-1 border-t border-white/[0.05] pt-1">
            <button
              type="button"
              onClick={() => toggle('section:otros')}
              aria-expanded={!collapsed.has('section:otros')}
              className="flex h-7 w-full items-center gap-1.5 px-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 transition-colors hover:bg-white/[0.04] hover:text-slate-300"
            >
              {collapsed.has('section:otros') ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              <FileCode2 size={13} className="text-slate-400" />
              <span>Otros archivos</span>
              <span className="ml-auto rounded-full bg-white/[0.05] px-1.5 py-px font-mono text-[9px] text-slate-500">{looseFiles.length}</span>
            </button>
            {!collapsed.has('section:otros') && (
              <>
                {legacyTree.map((node) => renderLegacyNode(node, 0))}
                {legacyTree.length === 0 && looseFiles.map((file) => renderFileRow(file, 0, file.path.split('/').pop() ?? file.path))}
              </>
            )}
          </div>
        )}

        {workspaceFiles.length === 0 && (
          <p className="px-3 py-4 text-[11px] leading-relaxed text-slate-500">
            Aún no hay proyectos. Pídele a Yosseling una presentación, un documento, una hoja de cálculo o una página web.
          </p>
        )}
      </div>
    </div>
  );
}
