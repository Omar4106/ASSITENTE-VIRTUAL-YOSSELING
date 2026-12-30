'use client';

import { useShallow } from 'zustand/react/shallow';
import { useEffect, useMemo, useRef, useState } from 'react';
import { escapeHtml, artifactBaseName, sanitizeArtifactText, markdownToHtml, createConsoleDebugScript, removeBrokenInlineScripts, injectIntoHead, inlineWorkspaceAssets } from '@/lib/workspace-preview';
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist';
import { useCollaboration, encodeBase64Update, type CollaborationWorkspace } from './useCollaboration';
import * as Y from 'yjs';
import mammoth from 'mammoth';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Github,
  Maximize2,
  Minimize2,
  MonitorPlay,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Share2,
  Sparkles,
  Terminal,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { preparePrivateSpace } from '@/lib/supabase/guest';
import { createClient as createSupabaseClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { FileExplorer } from '@/components/workspace/FileExplorer';
import { CodeEditor } from '@/components/workspace/CodeEditor';
import { WebContainerRunner } from '@/components/workspace/WebContainerRunner';
import { SlideDeckPreview, SpreadsheetPreview, parseSlideDeck, parseSpreadsheet } from '@/components/workspace/ArtifactPreview';
import { RequestEdit } from './RequestEdit';
import { AdvancedCanvasButton } from './AdvancedCanvasEntry';
import { editableKind, extractReadableTitle, projectKeyFromPath, uniqueArtifactPath } from '@/lib/artifacts';
import { fillTemplate, OFFICE_STARTERS, templateFields } from '@/lib/artifact-templates';
import { designs, transitions, styleWeb, tableRow, editableTables, type Design, type Transition } from '@/lib/studio';
import { animatePptx, styledWorkbook } from '@/lib/studio-export';
import { SheetEditor, SourceEditor } from './LiveEditor';
import { openStudio } from '@/lib/visual-project';
import { makeDocx } from '@/lib/artifact-docx';
import { buildPresentation } from '@/lib/artifact-presentation';
import type { WorkspaceFile } from '@/types';

const TAB_ITEMS = [
  { key: 'preview', label: 'Vista previa' },
  { key: 'code', label: 'Código' },
  { key: 'exports', label: 'Exportar' },
] as const;

const PREVIEW_STYLES = [
  { key: 'academic', label: 'Académico' },
  { key: 'serif', label: 'Serif Minimal' },
  { key: 'neon', label: 'Neón Oscuro' },
  { key: 'executive', label: 'Ejecutivo' },
] as const;

const QUICK_STARTERS = [
  ...OFFICE_STARTERS,
  {
    id: 'article',
    name: 'Redactar artículo científico',
    type: 'document' as const,
    language: 'markdown',
    path: 'article.md',
    content: '# Artículo científico\n\n## Introducción\n\nEscribe aquí la hipótesis y el marco teórico.',
  },
  {
    id: 'landing',
    name: 'Crear landing page minimalista',
    type: 'web' as const,
    language: 'html',
    path: 'landing.html',
    content: `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0a0c; color: #f5f3ff; font-family: Inter, sans-serif; }
      .card { max-width: 880px; padding: 48px; border-radius: 22px; background: rgba(168,85,247,0.08); border: 1px solid rgba(168,85,247,0.2); }
      h1 { font-size: 56px; margin-bottom: 16px; }
      p { color: #d4d4d8; line-height: 1.7; }
      button { background: #8b5cf6; border: none; border-radius: 12px; color: white; padding: 12px 20px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Yosseling Studio</h1>
      <p>Un producto listo para presentar con una estética premium y minimalista.</p>
      <button>Comenzar</button>
    </div>
  </body>
</html>`,
  },
  {
    id: 'python',
    name: 'Script Python',
    type: 'document' as const,
    language: 'python',
    path: 'script.py',
    content: 'def main():\n    print("Hola desde Yosseling")\n\nif __name__ == "__main__":\n    main()',
  },
] as const;

type WorkspaceArtifact = {
  id: string;
  name: string;
  type: 'document' | 'web';
  content: string;
  language: 'markdown' | 'html' | 'json' | 'typescript' | 'javascript' | 'css' | 'python' | 'jsx' | 'tsx' | 'py';
  path: string;
  createdAt: number;
  updatedAt: number;
};


function toMarkdownTable(rows: unknown[][]) {
  if (!rows.length) return '';
  const width = rows.reduce((n,row) => Math.max(n,row.length),1);
  const lines = rows.map(row => tableRow(Array.from({length: width}, (_,i) => String(row[i] ?? ''))));
  lines.splice(1,0,tableRow(Array(width).fill('---')));
  return lines.join('\n');
}

async function parseImportedFile(file: File): Promise<WorkspaceArtifact> {
  if (file.size > 16 * 1024 * 1024) throw new Error('El límite por archivo es de 16 MB.');
  const fileName = file.name || 'documento-importado';
  const lowerName = fileName.toLowerCase();
  const now = Date.now();

  if (lowerName.endsWith('.pdf')) {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await (pdfjsLib as any).getDocument({ data: arrayBuffer }).promise;
    const pages: string[] = [];
    for (let index = 1; index <= pdf.numPages; index += 1) {
      const page = await pdf.getPage(index);
      const text = await page.getTextContent();
      const pageText = text.items.map((item: any) => (typeof item.str === 'string' ? item.str : '')).join(' ');
      pages.push(pageText.trim());
    }

    return {
      id: `import-pdf-${now}`,
      name: fileName,
      type: 'document',
      content: pages.filter(Boolean).join('\n\n') || `# Documento PDF importado\n\n${fileName}`,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    const content = (result.value || '').trim() || `# Documento DOCX importado\n\n${fileName}`;

    return {
      id: `import-docx-${now}`,
      name: fileName,
      type: 'document',
      content,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.pptx')) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const slideEntries = Object.keys(zip.files)
      .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/.test(entry))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (slideEntries.length > 120) throw new Error('Importa un máximo de 120 diapositivas a la vez.');

    const textBlocks: string[] = [];
    for (const entry of slideEntries) {
      const xml = await zip.file(entry)?.async('string');
      if (!xml) continue;
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const text = Array.from(doc.getElementsByTagNameNS('*', 'p'))
        .map((node) => Array.from(node.getElementsByTagNameNS('*', 't'), (run) => run.textContent).join('').trim())
        .filter(Boolean);
      const ownDeck = text.includes('Yosseling') && text.some((line) => /^\d+ \/ \d+$/.test(line));
      const lines = ownDeck
        ? text.slice(1, -2).filter((line) => !/^\d{2}$/.test(line))
        : text;
      const heading = lines.shift() || 'Diapositiva ' + (textBlocks.length + 1);
      const notesXml = await zip.file(entry.replace('slides/slide', 'notesSlides/notesSlide'))?.async('string');
      if (notesXml) {
        const notes = new DOMParser().parseFromString(notesXml, 'application/xml');
        for (const shape of Array.from(notes.getElementsByTagNameNS('*', 'sp'))) {
          if (shape.getElementsByTagNameNS('*', 'ph')[0]?.getAttribute('type') !== 'body') continue;
          for (const run of Array.from(shape.getElementsByTagNameNS('*', 't'))) {
            if (run.textContent?.trim()) lines.push('> Notas: ' + run.textContent.trim());
          }
        }
      }
      textBlocks.push(['# ' + heading, ...lines].join('\n'));
    }

    return {
      id: `import-pptx-${now}`,
      name: fileName,
      type: 'document',
      content: textBlocks.length ? textBlocks.map((text) => text.trim()).join('\n\n') : `# Presentación importada\n\n${fileName}`,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.csv')) {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    let total = 0;
    const tableContent = workbook.SheetNames.map(name => {
      const sheet = workbook.Sheets[name];
      if (!sheet['!ref']) return '';
      const range = XLSX.utils.decode_range(sheet['!ref']);
      total += (range.e.r+1)*(range.e.c+1);
      if (total > 150000 || range.e.c >= 256) throw new Error('El libro supera el límite de 150 000 celdas o 256 columnas.');
      const rows = XLSX.utils.sheet_to_json(sheet, { header:1, range:0, raw:false, defval:'' }) as string[][];
      for (const [address, cell] of Object.entries(sheet)) {
        if (address.startsWith('!') || !cell?.f || !/^(SUM|AVERAGE|MIN|MAX)\([A-Z]\d+:[A-Z]\d+\)$/i.test(cell.f)) continue;
        const {r,c} = XLSX.utils.decode_cell(address);
        if (rows[r]) rows[r][c] = '=' + cell.f;
      }
      return '## Hoja: ' + name + '\n\n' + toMarkdownTable(rows);
    }).filter(Boolean).join('\n\n');
    if (!tableContent) throw new Error('No hay tablas en este libro.');

    return {
      id: `import-sheet-${now}`,
      name: fileName,
      type: 'document',
      content: tableContent,
      language: 'markdown',
      path: fileName,
      createdAt: now,
      updatedAt: now,
    };
  }

  const text = await file.text();
  return {
    id: `import-text-${now}`,
    name: fileName,
    type: lowerName.endsWith('.html') ? 'web' : 'document',
    content: text || `# Documento importado\n\n${fileName}`,
    language: lowerName.endsWith('.html') ? 'html' : 'markdown',
    path: fileName,
    createdAt: now,
    updatedAt: now,
  };
}

type CanvasTemplate = Pick<WorkspaceArtifact, 'name' | 'path' | 'type' | 'content' | 'language'>;

function createTemplateCopy(template: CanvasTemplate, existing: WorkspaceFile[]): WorkspaceArtifact {
  const now = Date.now();
  return {
    ...template,
    id: typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'template-' + now,
    path: uniqueArtifactPath(template.path, existing.map((file) => file.path)),
    createdAt: now,
    updatedAt: now,
  };
}

function editedArtifact(artifact: WorkspaceArtifact, content: string): WorkspaceArtifact {
  return { ...artifact, content, updatedAt: Date.now() };
}

export function WorkspaceCanvas({
  currentArtifact,
  onArtifactChange,
  collaboration,
  isChatCollapsed = false,
  isFullIdeMode = false,
  onToggleChat,
  onToggleFullIde,
  onCloseWorkspace,
}: {
  currentArtifact?: WorkspaceArtifact | null;
  onArtifactChange?: (artifact: WorkspaceArtifact) => void;
  collaboration?: CollaborationWorkspace;
  isChatCollapsed?: boolean;
  isFullIdeMode?: boolean;
  onToggleChat?: () => void;
  onToggleFullIde?: () => void;
  onCloseWorkspace?: () => void;
}) {
  const {
    workspaceFiles,
    activeWorkspaceFile,
    workspacePanelTab,
    setWorkspacePanelTab,
    setWorkspaceFiles,
    setActiveWorkspaceFile,
    setIsWorkspaceOpen,
  } = useAppStore(useShallow(state => ({
    workspaceFiles: state.workspaceFiles,
    activeWorkspaceFile: state.activeWorkspaceFile,
    workspacePanelTab: state.workspacePanelTab,
    setWorkspacePanelTab: state.setWorkspacePanelTab,
    setWorkspaceFiles: state.setWorkspaceFiles,
    setActiveWorkspaceFile: state.setActiveWorkspaceFile,
    setIsWorkspaceOpen: state.setIsWorkspaceOpen,
  })));

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewFrame = useRef<HTMLIFrameElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const selectedWorkspaceFile = workspaceFiles.find((file) => file.id === activeWorkspaceFile) ?? workspaceFiles[0];
  const defaultArtifact = useMemo<WorkspaceArtifact | null>(() =>
    currentArtifact && currentArtifact.id === selectedWorkspaceFile?.id
      ? {...currentArtifact, content:selectedWorkspaceFile.content, updatedAt:selectedWorkspaceFile.updatedAt}
      : currentArtifact ?? (selectedWorkspaceFile ? {
    id: selectedWorkspaceFile.id,
    name: selectedWorkspaceFile.path.split('/').pop() ?? 'artifact',
    type: selectedWorkspaceFile.path.endsWith('.html') || selectedWorkspaceFile.content.includes('<html') ? 'web' : 'document',
    content: selectedWorkspaceFile.content,
    language: selectedWorkspaceFile.language,
    path: selectedWorkspaceFile.path,
    createdAt: selectedWorkspaceFile.createdAt,
    updatedAt: selectedWorkspaceFile.updatedAt,
  } : null), [currentArtifact, selectedWorkspaceFile]);

  // Solo se conserva el historial de la pestaña activa. Nunca se arrastran versiones entre proyectos.
  const [history, setHistory] = useState<{ versions: WorkspaceArtifact[]; index: number }>({ versions: [], index: 0 });
  const previous = history.versions[history.index];
  if (defaultArtifact?.id !== previous?.id || defaultArtifact?.content !== previous?.content) {
    const versions = !defaultArtifact ? [] : previous?.id === defaultArtifact.id
      ? [...history.versions.slice(0, history.index + 1), defaultArtifact].slice(-8)
      : [defaultArtifact];
    setHistory({ versions, index: Math.max(0, versions.length - 1) });
  }
  const [copied, setCopied] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [previewStyle, setPreviewStyle] = useState<'academic' | 'serif' | 'neon' | 'executive'>('academic');
  const [consoleLogs, setConsoleLogs] = useState<Array<{ id: number; level: 'log' | 'error'; message: string }>>([]);
  const [ghostMenu, setGhostMenu] = useState<{ visible: boolean; x: number; y: number; text: string }>({ visible: false, x: 0, y: 0, text: '' });
  const [imageModal, setImageModal] = useState<{ open: boolean; paragraph: string; prompt: string; style: 'Academic' | 'Photography' | 'Illustration' | 'Editorial' }>({ open: false, paragraph: '', prompt: '', style: 'Academic' });
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const [githubRepositoryUrl, setGithubRepositoryUrl] = useState('');
  const [githubBusy, setGithubBusy] = useState(false);
  const [githubStatus, setGithubStatus] = useState('');
  const [githubRepo, setGithubRepo] = useState<{ owner: string; repository: string; branch: string; headSha: string } | null>(null);
  const [collaborationStatus, setCollaborationStatus] = useState('');
  const [collaboratorCount, setCollaboratorCount] = useState(1);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const [exportNotice, setExportNotice] = useState('');
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
    }
  }, []);

  useEffect(() => {
    if (!activeWorkspaceFile || !onArtifactChange) return;
    const file = workspaceFiles.find((entry) => entry.id === activeWorkspaceFile);
    if (!file || (currentArtifact?.id === file.id && currentArtifact.content === file.content)) return;
    onArtifactChange({
      id: file.id,
      name: file.path.split('/').pop() ?? 'artifact',
      type: file.path.endsWith('.html') || file.content.includes('<html') ? 'web' : 'document',
      content: file.content,
      language: file.language,
      path: file.path,
      createdAt: file.createdAt,
      updatedAt: file.updatedAt,
    });
  }, [activeWorkspaceFile, currentArtifact?.content, currentArtifact?.id, onArtifactChange, workspaceFiles]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!previewFrame.current || event.source !== previewFrame.current.contentWindow) return;
      if (event.data?.source !== 'yosseling-canvas-console') return;
      const nextLog: { id: number; level: 'log' | 'error'; message: string } = {
        id: Date.now() + Math.random(),
        level: event.data.level === 'error' ? 'error' : 'log',
        message: Array.isArray(event.data.args) ? event.data.args.slice(0, 12).filter((arg: unknown) => typeof arg === 'string').join(' ').slice(0, 3000) : '',
      };
      setConsoleLogs((previous) => [...previous.slice(-20), nextLog]);
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const syncEdit = useCollaboration(collaboration, value => {
    if (!defaultArtifact || defaultArtifact.content === value) return;
    const next = editedArtifact(defaultArtifact, value);
    onArtifactChange?.(next);
    setWorkspaceFiles(useAppStore.getState().workspaceFiles.map(file => file.id === next.id
      ? { ...file, content: value, updatedAt: next.updatedAt } : file));
  }, setCollaborationStatus, setCollaboratorCount);

  const liveArtifact = defaultArtifact;
  const [editingId, edit] = useState('');
  const [requestId, setRequestId] = useState('');
  const canRequestEdit = !collaboration && selectedWorkspaceFile && selectedWorkspaceFile.id === liveArtifact?.id && editableKind(selectedWorkspaceFile);
  const editing = editingId === liveArtifact?.id;
  const [slidePosition, slideTo] = useState({id:'', page:0});
  const slideNumber = slidePosition.id === liveArtifact?.id ? slidePosition.page : 0;
  const navigate = (page:number) => slideTo({id:liveArtifact?.id ?? '',page});
  const [compact, setCompact] = useState(false);
  const design = selectedWorkspaceFile?.design ?? 'classic';
  const transition = selectedWorkspaceFile?.transition ?? (liveArtifact?.path.startsWith('presentaciones/') ? 'push' : 'none');
  const customize = (patch: Pick<WorkspaceFile,'design'|'transition'>) => {
    setWorkspaceFiles(useAppStore.getState().workspaceFiles.map(item => item.id === liveArtifact?.id ? {...item,...patch} : item));
  };

  const fields = useMemo(() => liveArtifact?.type === 'document' && liveArtifact.language === 'markdown'
    ? templateFields(liveArtifact.content)
    : [], [liveArtifact]);

  const previewDoc = useMemo(() => {
    if (!liveArtifact) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    const rawContent = liveArtifact.content.trim();
    if (!rawContent) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    const lower = liveArtifact.path.toLowerCase();
    const rawLower = rawContent.slice(0, 2000).toLowerCase();
    const isWebArtifact = liveArtifact.type === 'web'
      || lower.endsWith('.html')
      || lower.endsWith('.htm')
      || /<!doctype\s+html|<html\b|<body\b|<script\b|<main\b|<section\b/.test(rawLower);

    if (isWebArtifact) {
      const content = rawContent;
      const html = /^<!doctype\s+html|^<html\b|^<body\b/i.test(content) ? content : `
        <html>
          <body style="margin:0;background:#0a0a0c;color:#e5e7eb;font-family:Inter,Segoe UI,sans-serif;padding:24px;">
            ${content}
          </body>
        </html>
      `;
      const withAssets = inlineWorkspaceAssets(styleWeb(html, design, transition), liveArtifact.path, workspaceFiles);
      return injectIntoHead(removeBrokenInlineScripts(withAssets), createConsoleDebugScript());
    }

    const content = sanitizeArtifactText(rawContent).trim();
    if (!content) return '<html><body style="padding:24px;color:#e5e7eb;background:#0a0a0c;">Sin contenido</body></html>';

    if (liveArtifact.language === 'markdown' || lower.endsWith('.md') || /^(#\s|[-*]\s|\d+\.\s)/m.test(content) || content.includes('```')) {
      return markdownToHtml(content, previewStyle, design);
    }

    return `
      <html>
        <body style="margin:0;background:#0a0a0c;color:#e5e7eb;font-family:ui-monospace,monospace;padding:24px;">
          <pre style="white-space:pre-wrap;word-break:break-word;">${escapeHtml(content)}</pre>
        </body>
      </html>
    `;
  }, [liveArtifact, previewStyle, workspaceFiles, design, transition]);

  const activeFileMeta = useMemo(
    () => (liveArtifact ? workspaceFiles.find((file) => file.path === liveArtifact.path) : undefined),
    [liveArtifact, workspaceFiles],
  );
  const liveProjectKey = liveArtifact ? projectKeyFromPath(liveArtifact.path) : '';
  const isDeckArtifact = Boolean(liveArtifact && (
    activeFileMeta?.artifactKind === 'pptx'
    || liveArtifact.path.toLowerCase().startsWith('presentaciones/')
    || /\.pptx$/i.test(liveArtifact.path)
  ));
  const isSheetArtifact = Boolean(liveArtifact && (
    activeFileMeta?.artifactKind === 'xlsx'
    || liveArtifact.path.toLowerCase().startsWith('hojas-calculo/')
    || /\.(xlsx?|csv)$/i.test(liveArtifact.path)
  ));
  const deckPreview = useMemo(
    () => (isDeckArtifact && liveArtifact ? parseSlideDeck(liveArtifact.content, liveArtifact.name) : null),
    [isDeckArtifact, liveArtifact],
  );
  const projectHasRunnableApp = useMemo(() => {
    if (!liveArtifact) return false;
    const projectPrefix = liveProjectKey ? `${liveProjectKey}/` : '';
    return workspaceFiles.some((file) => {
      const normalized = file.path.replace(/\\/g, '/');
      if (normalized !== `${projectPrefix}package.json` && normalized !== 'package.json') return false;
      if (projectPrefix && !normalized.startsWith(projectPrefix)) return false;
      return workspaceFiles.some((candidate) => {
        const candidatePath = candidate.path.replace(/\\/g, '/');
        return candidatePath.startsWith(projectPrefix) && /\.(?:tsx?|jsx?)$/i.test(candidatePath);
      });
    });
  }, [liveArtifact, liveProjectKey, workspaceFiles]);

  const previewSupportsStyles = useMemo(() => {
    if (!liveArtifact) return false;
    if (isDeckArtifact || isSheetArtifact) return false;
    const rawContent = liveArtifact.content.trim();
    if (!rawContent) return false;
    const lower = liveArtifact.path.toLowerCase();
    const rawLower = rawContent.slice(0, 2000).toLowerCase();
    const isWebArtifact = liveArtifact.type === 'web'
      || lower.endsWith('.html')
      || lower.endsWith('.htm')
      || /<!doctype\s+html|<html\b|<body\b|<script\b|<main\b|<section\b/.test(rawLower);
    if (isWebArtifact) return false;
    const content = sanitizeArtifactText(rawContent);
    return lower.endsWith('.md') || /^(#\s|[-*]\s|\d+\.\s)/m.test(content) || content.includes('```');
  }, [liveArtifact, isDeckArtifact, isSheetArtifact]);

  const updateActiveFile = (nextContent: string) => {
    if (!liveArtifact) return;
    const updatedArtifact = editedArtifact(liveArtifact, nextContent);
    if (collaboration && !syncEdit(nextContent)) return;
    if (onArtifactChange) onArtifactChange(updatedArtifact);
    const currentFiles = useAppStore.getState().workspaceFiles;
    setWorkspaceFiles(currentFiles.map((file) => file.id === liveArtifact.id
      ? { ...file, content: nextContent, isModified: true, updatedAt: updatedArtifact.updatedAt }
      : file));
  };

  const applyImportedArtifact = (artifact: WorkspaceArtifact) => {
    const language = artifact.language;
    const fileType: WorkspaceFile['type'] = language === 'css' ? 'style'
      : language === 'json' ? 'config'
        : language === 'tsx' || language === 'jsx' ? 'component'
          : language === 'html' ? 'page'
            : 'other';
    const importedFile: WorkspaceFile = {
      id: artifact.id,
      path: artifact.path,
      content: artifact.content,
      language,
      type: fileType,
      artifactKind: /^(presentaciones\/)|\.pptx$/i.test(artifact.path) ? 'pptx'
        : /^(documentos\/)|\.docx$/i.test(artifact.path) ? 'docx' : undefined,
      isModified: true,
      createdAt: artifact.createdAt,
      updatedAt: artifact.updatedAt,
    };
    const currentFiles = useAppStore.getState().workspaceFiles;
    setWorkspaceFiles([
      ...currentFiles.filter((file) => file.path !== artifact.path && file.id !== artifact.id),
      importedFile,
    ]);
    setActiveWorkspaceFile(importedFile.id);
    if (onArtifactChange) onArtifactChange(artifact);
    setWorkspacePanelTab('preview');
    setIsWorkspaceOpen(true);
  };

  const handleGithubImport = async () => {
    if (collaboration) { setGithubStatus('Abre tu espacio personal para importar archivos.'); return; }
    setGithubBusy(true);
    setGithubStatus('');
    try {
      const supabase = createSupabaseClient();
      const { data: { session } } = await supabase.auth.getSession();
      const response = await fetch('/api/github/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: githubRepositoryUrl, token: session?.provider_token }),
      });
      const result = await response.json() as {
        error?: string;
        repository?: string;
        branch?: string;
        headSha?: string;
        manifests?: string[];
        files?: Array<{ path: string; content: string; sha: string }>;
      };
      if (!response.ok || !result.files?.length || !result.repository || !result.branch || !result.headSha) {
        throw new Error(result.error ?? 'GitHub no devolvió un árbol de archivos válido.');
      }

      const now = Date.now();
      const importedFiles = result.files.map((file) => {
        const extension = file.path.split('.').pop()?.toLowerCase() ?? '';
        const language: WorkspaceArtifact['language'] =
          extension === 'html' ? 'html'
            : extension === 'json' ? 'json'
              : extension === 'css' ? 'css'
                : extension === 'md' ? 'markdown'
                  : extension === 'py' ? 'python'
                    : extension === 'jsx' ? 'jsx'
                      : extension === 'tsx' ? 'tsx'
                        : extension === 'js' || extension === 'mjs' ? 'javascript'
                          : 'typescript';
        return {
          id: `github-${result.repository}-${file.path}`,
          path: file.path,
          content: file.content,
          language,
          type: extension === 'css' ? 'style' as const
            : extension === 'json' ? 'config' as const
              : extension === 'html' || /(^|\/)(page|index)\.(tsx?|jsx?)$/i.test(file.path) ? 'page' as const
                : /(^|\/)(component|components)(\/|$)/i.test(file.path) ? 'component' as const
                  : 'other' as const,
          isModified: false,
          createdAt: now,
          updatedAt: now,
        };
      });

      const preferredFile = importedFiles.find((file) => /(^|\/)index\.html$/i.test(file.path))
        ?? importedFiles.find((file) => /(^|\/)(App|page)\.(tsx|jsx|html)$/i.test(file.path))
        ?? importedFiles.find((file) => /^README\.md$/i.test(file.path))
        ?? importedFiles[0];
      if (!preferredFile) throw new Error('El repositorio no contiene archivos compatibles.');
      const previous = useAppStore.getState().workspaceFiles;
      const paths = new Set(importedFiles.map(file => file.path));
      if (previous.some(file => paths.has(file.path) && (file.isModified || !importedFiles.some(entry => entry.id === file.id)))) {
        throw new Error('Hay archivos con las mismas rutas. Guarda los cambios o cambia sus nombres antes de importar.');
      }
      setWorkspaceFiles([preferredFile, ...importedFiles.filter(file => file.id !== preferredFile.id), ...previous.filter(file => !paths.has(file.path))]);

      const [owner, repository] = result.repository.split('/');
      setGithubRepo({ owner, repository, branch: result.branch, headSha: result.headSha });
      const isWeb = preferredFile.language === 'html';
      applyImportedArtifact({
        id: preferredFile.id,
        name: result.repository,
        type: isWeb ? 'web' : 'document',
        content: preferredFile.content,
        language: preferredFile.language,
        path: preferredFile.path,
        createdAt: now,
        updatedAt: now,
      });
      setActiveWorkspaceFile(preferredFile.id);
      setGithubStatus(`Importados ${importedFiles.length} archivos de ${result.repository}. Las dependencias no se ejecutan ni instalan automáticamente.`);
      if (result.manifests?.length) {
        setGithubStatus((status) => `${status} Manifiestos detectados: ${result.manifests?.join(', ')}.`);
      }
      setGithubDialogOpen(false);
    } catch (error) {
      console.error('[Workspace] GitHub import failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo importar el repositorio.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleConnectGithub = async () => {
    try {
      await preparePrivateSpace();
      const supabase = createSupabaseClient();
      const { data, error } = await supabase.auth.linkIdentity({
        provider: 'github',
        options: {
          scopes: 'repo',
          redirectTo: `${window.location.origin}/auth/callback?next=/`,
        },
      });
      if (error) throw error;
      if (!data.url) throw new Error('Supabase no devolvió una URL de autorización de GitHub.');
      window.location.assign(data.url);
    } catch (error) {
      console.error('[Workspace] GitHub OAuth failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo conectar GitHub. Verifica que el proveedor esté habilitado en Supabase.');
    }
  };

  const handleGithubCommit = async () => {
    if (!githubRepo) return;
    const message = window.prompt('Confirma el mensaje del commit:', `Update ${liveArtifact?.path ?? 'workspace'} with Yosseling`);
    if (!message?.trim()) return;

    setGithubBusy(true);
    setGithubStatus('');
    try {
      const { data: { session } } = await createSupabaseClient().auth.getSession();
      if (!session?.provider_token) {
        setGithubStatus('GitHub no está conectado. Conecta tu identidad de GitHub y vuelve a importar el repositorio.');
        return;
      }
      const files = workspaceFiles.map(({ path, content }) => ({ path, content }));
      const response = await fetch('/api/github/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...githubRepo, token: session.provider_token, message, files }),
      });
      const result = await response.json() as { error?: string; sha?: string; url?: string };
      if (!response.ok || !result.sha) throw new Error(result.error ?? 'No se pudo publicar el commit.');
      setGithubRepo({ ...githubRepo, headSha: result.sha });
      setGithubStatus(result.url ? `Push completado: ${result.url}` : `Push completado (${result.sha.slice(0, 7)}).`);
    } catch (error) {
      console.error('[Workspace] GitHub push failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo hacer el push.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleShareArtifact = async () => {
    if (!liveArtifact) return;
    setGithubBusy(true);
    setGithubStatus('');
    try {
      await preparePrivateSpace();
      const response = await fetch('/api/workspace/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactId: liveArtifact.id,
          name: liveArtifact.name,
          type: liveArtifact.type,
          path: liveArtifact.path,
          content: liveArtifact.content,
        }),
      });
      const result = await response.json() as { error?: string; publicId?: string };
      if (!response.ok || !result.publicId) throw new Error(result.error ?? 'No se pudo publicar el artefacto.');
      const publicUrl = `${window.location.origin}/preview/${result.publicId}`;
      try {
        await navigator.clipboard.writeText(publicUrl);
        setGithubStatus('Enlace público copiado al portapapeles.');
      } catch {
        setGithubStatus(`Enlace público: ${publicUrl}`);
      }
    } catch (error) {
      console.error('[Workspace] Publishing artifact failed:', error);
      setGithubStatus(error instanceof Error ? error.message : 'No se pudo generar el enlace público.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleCreateCollaborationInvite = async () => {
    if (!liveArtifact) return;
    setGithubBusy(true);
    setCollaborationStatus('');
    try {
      await preparePrivateSpace();
      const doc = new Y.Doc();
      doc.getText('content').insert(0, liveArtifact.content);
      const documentState = encodeBase64Update(Y.encodeStateAsUpdate(doc));
      doc.destroy();

      const response = await fetch('/api/workspace/collaborate/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          artifactId: liveArtifact.id,
          name: liveArtifact.name,
          type: liveArtifact.type,
          path: liveArtifact.path,
          content: liveArtifact.content,
          documentState,
        }),
      });
      const result = await response.json() as { error?: string; collaborationInviteId?: string };
      if (!response.ok || !result.collaborationInviteId) {
        throw new Error(result.error ?? 'No se pudo crear el enlace de coedición.');
      }
      const inviteUrl = `${window.location.origin}/collab/${result.collaborationInviteId}`;
      try {
        await navigator.clipboard.writeText(inviteUrl);
        setCollaborationStatus('Enlace secreto copiado. Solo usuarios autenticados podrán unirse.');
      } catch {
        setCollaborationStatus(`Enlace secreto (compártelo con cuidado): ${inviteUrl}`);
      }
    } catch (error) {
      console.error('[Workspace collaboration] Could not create invite:', error);
      setCollaborationStatus(error instanceof Error ? error.message : 'No se pudo crear la invitación.');
    } finally {
      setGithubBusy(false);
    }
  };

  const handleImportFiles = async (files: FileList | File[] | null) => {
    if (collaboration) { setGithubStatus('Abre tu espacio personal para importar archivos.'); return; }
    if (!files || files.length === 0) return;
    const [file] = Array.from(files);
    if (!file) return;

    if (/\.(png|jpe?g|webp|pdf)$/i.test(file.name)) {
      openStudio(file);
      if (importInputRef.current) importInputRef.current.value = '';
      setIsDraggingFile(false);
      return;
    }
    setIsImporting(true);
    try {
      const imported = await parseImportedFile(file);
      imported.path = uniqueArtifactPath(imported.path, useAppStore.getState().workspaceFiles.map((file) => file.path));
      applyImportedArtifact(imported);
    } catch (error) {
      console.error('[Workspace import] Could not parse the selected file:', error);
      setGithubStatus(error instanceof Error ? `No se pudo importar ${file.name}: ${error.message}` : `No se pudo importar ${file.name}.`);
    } finally {
      setIsImporting(false);
      setIsDraggingFile(false);
      if (importInputRef.current) {
        importInputRef.current.value = '';
      }
    }
  };

  const handleOpenImageModal = () => {
    const paragraph = getSelectedParagraph();
    if (!paragraph) return;
    setImageModal({
      open: true,
      paragraph,
      prompt: paragraph.slice(0, 180),
      style: 'Academic',
    });
  };

  const handleCreateIllustration = async () => {
    if (!imageModal.paragraph) return;
    setIsGeneratingImage(true);
    try {
      const prompt = `${imageModal.prompt || imageModal.paragraph}, ${imageModal.style.toLowerCase()} style, editorial illustration, detailed, high quality`;
      const res = await fetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json() as { success?: boolean; imageUrl?: string; error?: string };
      if (!res.ok || !data.success || !data.imageUrl) {
        throw new Error(data.error ?? 'No se pudo generar la ilustración.');
      }
      const markdown = `\n\n![${imageModal.paragraph.slice(0, 36) || 'Ilustración'}](${data.imageUrl})\n`;
      const textarea = textareaRef.current;
      if (textarea) {
        const currentValue = textarea.value;
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        const nextValue = `${currentValue.slice(0, start)}${currentValue.slice(start, end)}${markdown}${currentValue.slice(end)}`;
        textarea.value = nextValue;
        updateActiveFile(nextValue);
      }
      setImageModal({ open: false, paragraph: '', prompt: '', style: 'Academic' });
    } catch {
      setImageModal((current) => ({ ...current, open: false }));
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const applyTemplate = (template: CanvasTemplate) => {
    if (collaboration) { setGithubStatus('Abre tu espacio personal para crear un proyecto.'); return; }
    applyImportedArtifact(createTemplateCopy(template, useAppStore.getState().workspaceFiles));
  };

  const handleCopy = async () => {
    if (!liveArtifact) return;
    try {
      await navigator.clipboard.writeText(liveArtifact.content);
      setCopied(true);
      setExportNotice('Contenido copiado al portapapeles.');
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setExportNotice('No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.');
    }
  };

  const handleDownload = () => {
    if (!liveArtifact) return;
    const blob = new Blob([liveArtifact.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = liveArtifact.path.replace(/\\/g, '/').split('/').pop() || 'yosseling-artifact.txt';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setExportNotice('Archivo descargado.');
  };

  const handleVersionStep = (offset: -1 | 1) => {
    const index = history.index + offset;
    const snapshot = history.versions[index];
    if (!snapshot || snapshot.id !== liveArtifact?.id || collaboration) return;
    setHistory({ ...history, index });
    updateActiveFile(snapshot.content);
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  const getSelectedParagraph = () => {
    const textarea = textareaRef.current;
    if (!textarea) return '';
    const value = textarea.value;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end).trim();
    if (selected) return selected;

    const before = value.slice(0, start);
    const after = value.slice(end);
    const beforeLine = before.split(/\n/).pop() ?? '';
    const afterLine = after.split(/\n/).find(Boolean) ?? '';
    return (beforeLine + afterLine).trim();
  };

  /**
   * Pide al servidor un archivo real (PDF con texto seleccionable, DOCX nativo o PPTX).
   * Devuelve el nombre descargado o null si falla (para usar el respaldo local).
   */
  const requestServerExport = async (kind: 'pdf' | 'docx' | 'pptx' | 'xlsx'): Promise<string | null> => {
    if (design !== 'classic' || kind === 'xlsx' || (kind === 'pptx' && transition !== 'none') || previewStyle !== 'academic' || !liveArtifact || navigator.onLine === false) return null;
    const profile = useAppStore.getState();
    if (!profile.authUser || profile.settings.runtimeMode === 'local') return null;
    try {
      const res = await fetch('/api/artifacts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          title: extractReadableTitle(kind, liveArtifact.content, artifactBaseName(liveArtifact.path)),
          content: liveArtifact.content,
        }),
      });
      if (!res.ok) {
        const detail = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error || `HTTP ${res.status}`);
      }
      if (res.redirected || res.headers.get('content-type')?.includes('text/html')) throw new Error('Sesión caducada.');
      const blob = await res.blob();
      if (!blob.size) throw new Error('El archivo exportado llegó vacío.');
      const headerName = res.headers.get('X-Artifact-Filename');
      let filename = `${artifactBaseName(liveArtifact.path)}.${kind}`;
      if (headerName) {
        try {
          filename = decodeURIComponent(headerName);
        } catch {
          /* conserva el nombre por defecto */
        }
      }
      downloadBlob(blob, filename);
      return filename;
    } catch (error) {
      console.warn(`[Export ${kind.toUpperCase()}] Respaldo local:`, error);
      return null;
    }
  };

  const handleExportPdf = async () => {
    if (!liveArtifact || isExportingPdf) return;
    setIsExportingPdf(true);
    setExportNotice('Preparando el PDF…');

    const serverFile = await requestServerExport('pdf');
    if (serverFile) {
      setExportNotice('PDF descargado.');
      setIsExportingPdf(false);
      return;
    }

    // La vista previa visible está aislada en un iframe sin `allow-same-origin` (y en la pestaña
    // Exportar ni siquiera está montada). Generamos una copia estática sin scripts en un iframe
    // oculto accesible para capturarla con html2canvas sin romper el aislamiento del preview.
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText =
      'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;pointer-events:none;background:#0a0a0c;';
    const cleanupFrame = () => frame.remove();

    try {
      const loaded = new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(
          () => reject(new Error('La vista previa tardó demasiado en cargar.')),
          12_000,
        );
        frame.addEventListener('load', () => {
          window.clearTimeout(timer);
          resolve();
        }, { once: true });
      });
      frame.srcdoc = previewDoc;
      document.body.appendChild(frame);
      await loaded;

      const doc = frame.contentDocument;
      if (!doc?.body) throw new Error('No se pudo preparar la vista previa.');
      const pageWidthPx = 794;
      const contentHeight = Math.max(
        doc.documentElement.scrollHeight,
        doc.body.scrollHeight,
        1123,
      );
      frame.style.height = `${contentHeight}px`;
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));

      const canvas = await html2canvas(doc.body, {
        backgroundColor: '#0a0a0c',
        scale: 2,
        width: pageWidthPx,
        height: contentHeight,
        windowWidth: pageWidthPx,
        windowHeight: contentHeight,
        logging: false,
      });
      if (!canvas.width || !canvas.height) throw new Error('La captura del documento quedó vacía.');

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 20;
      const imageWidth = pageWidth - margin * 2;
      const usableHeight = pageHeight - margin * 2;
      const pxPerPt = canvas.width / imageWidth;
      const sliceHeightPx = Math.max(1, Math.floor(usableHeight * pxPerPt));
      const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightPx));

      for (let page = 0; page < totalPages; page += 1) {
        if (page > 0) pdf.addPage();
        const sourceY = page * sliceHeightPx;
        const sliceHeight = Math.min(sliceHeightPx, canvas.height - sourceY);
        if (sliceHeight <= 0) break;

        const slice = document.createElement('canvas');
        slice.width = canvas.width;
        slice.height = sliceHeight;
        const context2d = slice.getContext('2d');
        if (!context2d) throw new Error('No se pudo crear la página del PDF.');
        context2d.fillStyle = '#0a0a0c';
        context2d.fillRect(0, 0, slice.width, slice.height);
        context2d.drawImage(canvas, 0, sourceY, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
        pdf.addImage(
          slice.toDataURL('image/png'),
          'PNG',
          margin,
          margin,
          imageWidth,
          sliceHeight / pxPerPt,
        );
      }

      pdf.save(`${artifactBaseName(liveArtifact.path)}.pdf`);
      setExportNotice('PDF descargado.');
    } catch (error) {
      console.error('[Export PDF] Error:', error);
      setExportNotice(
        error instanceof Error
          ? `No se pudo exportar el PDF: ${error.message}`
          : 'No se pudo exportar el PDF.',
      );
    } finally {
      cleanupFrame();
      setIsExportingPdf(false);
    }
  };

  const handleExportDocx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando el documento de Word…');

    const serverFile = await requestServerExport('docx');
    if (serverFile) {
      setExportNotice('Documento de Word (.docx) descargado.');
      return;
    }

    try {
      const base = artifactBaseName(liveArtifact.path);
      const blob = await makeDocx({ title: base, content: liveArtifact.content }, design);
      downloadBlob(blob, base + '.docx');
      setExportNotice('Word descargado desde este dispositivo.');
    } catch {
      setExportNotice('No se pudo crear el archivo Word. Prueba con un documento más pequeño.');
    }
  };

  const handleExportHtml = () => {
    if (!liveArtifact) return;
    const lower = liveArtifact.path.toLowerCase();
    const isHtmlArtifact = lower.endsWith('.html') || lower.endsWith('.htm')
      || liveArtifact.type === 'web'
      || /<!doctype html|<html\b/i.test(liveArtifact.content);
    const htmlContent = isHtmlArtifact ? styleWeb(liveArtifact.content, design, transition) : previewDoc;
    const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
    downloadBlob(blob, `${artifactBaseName(liveArtifact.path)}.html`);
    setExportNotice('Documento HTML descargado.');
  };

  const handleExportXlsx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando la hoja de cálculo…');
    const serverFile = await requestServerExport('xlsx');
    if (serverFile) {
      setExportNotice('Hoja de cálculo Excel (.xlsx) descargada.');
      return;
    }
    try {
      const sheets = editableTables(liveArtifact.content);
      const fallback = parseSpreadsheet(liveArtifact.content);
      const blob = await styledWorkbook(sheets.length ? sheets : fallback.length ? fallback :
        [{name:'Datos',rows:[['Contenido'],...liveArtifact.content.split('\n').map(line => [line])]}],design);
      downloadBlob(blob, `${artifactBaseName(liveArtifact.path)}.xlsx`);
      setExportNotice('Hoja de cálculo Excel (.xlsx) descargada.');
    } catch (error) {
      console.error('[Export XLSX] Error:', error);
      setExportNotice('No se pudo exportar la hoja de cálculo.');
    }
  };

  const handleExportPptx = async () => {
    if (!liveArtifact) return;
    setExportNotice('Preparando la presentación…');

    const serverFile = await requestServerExport('pptx');
    if (serverFile) {
      setExportNotice('Presentación PowerPoint (.pptx) descargada.');
      return;
    }

    try {
      const base = artifactBaseName(liveArtifact.path, 'presentacion');
      const pptx = buildPresentation({
        title: extractReadableTitle('pptx', liveArtifact.content, base),
        content: liveArtifact.content,
      }, design);
      const buffer = await pptx.write({outputType:'arraybuffer'}) as ArrayBuffer;
      downloadBlob(await animatePptx(buffer,transition), base + '.pptx');
      setExportNotice('Presentación PowerPoint descargada.');
    } catch (err) {
      console.error('[Export PPTX] Error:', err);
      setExportNotice('No se pudo exportar la presentación PowerPoint.');
    }
  };

  const handleSelection = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const selection = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (!selection.trim()) {
      setGhostMenu({ visible: false, x: 0, y: 0, text: '' });
      return;
    }

    const rect = textarea.getBoundingClientRect();
    const containerRect = textarea.parentElement?.getBoundingClientRect() ?? rect;
    const caretOffset = textarea.value.slice(0, textarea.selectionStart).split('\n').length;
    const top = rect.top - containerRect.top + (caretOffset - 1) * 22 - textarea.scrollTop;
    setGhostMenu({
      visible: true,
      x: Math.max(8, Math.min(containerRect.width - 210, rect.left - containerRect.left + 120)),
      y: Math.max(8, Math.min(containerRect.height - 44, top)),
      text: selection,
    });
  };

  const runGhostAction = (action: 'rewrite' | 'translate' | 'expand' | 'fix') => {
    const textarea = textareaRef.current;
    if (!textarea || !ghostMenu.text) return;
    const before = textarea.value.slice(0, textarea.selectionStart);
    const after = textarea.value.slice(textarea.selectionEnd);
    const selected = ghostMenu.text.trim();

    let finalText = selected;
    if (action === 'rewrite') finalText = `Reescrito: ${selected.trim()}`;
    if (action === 'translate') finalText = `[Traducción] ${selected.trim()}`;
    if (action === 'expand') finalText = `${selected.trim()}\n\nMás detalle: El contenido se amplía con contexto adicional y una estructura más clara.`;
    if (action === 'fix') finalText = selected.replace(/teh/gi, 'the').replace(/recieve/gi, 'receive').replace(/occured/gi, 'occurred');

    const nextValue = `${before}${finalText}${after}`;
    textarea.value = nextValue;
    updateActiveFile(nextValue);
    setGhostMenu({ visible: false, x: 0, y: 0, text: '' });
  };

  if (!liveArtifact) {
    return (
      <div className="flex h-full flex-col bg-[#090b12] text-slate-300">
        <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between py-1.5 [&_button]:min-h-9 [&_button]:min-w-9 gap-2 border-b border-white/[0.07] bg-[#17171e] px-3 sm:gap-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-sm font-bold text-violet-300">Y</div>
            <div className="hidden min-w-0 lg:block">
              <p className="text-[9px] leading-3 text-slate-500">Proyecto</p>
              <p className="truncate text-[11px] font-medium text-slate-200">{githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : 'Nuevo proyecto'}</p>
            </div>
            <button
              type="button"
              onClick={onToggleChat}
              disabled={!onToggleChat}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
              aria-label={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
            >
              {isChatCollapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
              <span className="hidden xl:inline">{isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}</span>
            </button>
          </div>
          <nav className="order-last flex w-full items-center justify-center rounded-md md:order-none md:w-auto border border-white/[0.07] bg-[#101116] p-0.5" aria-label="Vistas del área de trabajo">
            {TAB_ITEMS.slice(0, 2).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setWorkspacePanelTab(tab.key)}
                aria-current={workspacePanelTab === tab.key ? 'page' : undefined}
                className={cn(
                  'whitespace-nowrap rounded px-2.5 py-1.5 text-[10px] transition sm:px-3',
                  workspacePanelTab === tab.key ? 'bg-[#292a34] text-white' : 'text-slate-400 hover:text-white',
                )}
              >
                {tab.key === 'code' ? 'Editar' : tab.label}
              </button>
            ))}
          </nav>
          <div className="flex min-w-0 items-center justify-end gap-1">
            <AdvancedCanvasButton />
            <button
              type="button"
              onClick={() => githubRepo ? void handleGithubCommit() : setGithubDialogOpen(true)}
              disabled={githubBusy}
              className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] lg:inline-flex"
            >
              <RefreshCw size={12} className={githubBusy ? 'animate-spin' : ''} /> Sincronizar
            </button>
            <button
              type="button"
              onClick={() => setGithubDialogOpen(true)}
              disabled={githubBusy}
              className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] xl:inline-flex"
            >
              <Github size={12} /> Repositorio Git
            </button>
            <button
              type="button"
              onClick={() => void handleShareArtifact()}
              disabled={githubBusy}
              aria-label="Compartir proyecto"
              title="Compartir proyecto"
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06] disabled:opacity-50"
            >
              <Share2 size={12} /><span className="hidden 2xl:inline">Compartir</span>
            </button>
            {!collaboration && (
              <button
                type="button"
                onClick={() => void handleCreateCollaborationInvite()}
                disabled={githubBusy}
                className="hidden rounded-md border border-white/[0.08] p-1.5 text-slate-300 hover:bg-white/[0.06] lg:inline-flex"
                title="Invitar colaboradores"
              >
                <Users size={12} />
              </button>
            )}
            <button type="button" aria-label="Exportar" title="Exportar" onClick={() => setWorkspacePanelTab('exports')} className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 hover:bg-white/[0.06]">
              <Download size={12} /><span className="hidden sm:inline">Exportar</span>
            </button>
            <button
              type="button"
              onClick={onToggleFullIde}
              disabled={!onToggleFullIde}
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-violet-400/25 bg-violet-400/10 px-2 py-1.5 text-[10px] text-violet-100 hover:bg-violet-400/20 lg:inline-flex disabled:opacity-50"
            >
              {isFullIdeMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              {isFullIdeMode ? 'Salir del IDE' : 'Modo IDE completo'}
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={isImporting}
              aria-label="Importar archivos"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
              title={isImporting ? 'Importando…' : 'Importar archivos'}
            >
              <FolderOpen size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsWorkspaceOpen(false);
                onCloseWorkspace?.();
              }}
              aria-label="Cerrar Workspace"
              className="rounded-md p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        </header>

        <input
          ref={importInputRef}
          type="file"
          accept=".pdf,.docx,.pptx,.xlsx,.csv,.html,.md,.txt,.jpg,.jpeg,.png,.webp"
          className="hidden"
          onChange={(event) => void handleImportFiles(event.target.files)}
        />

        {githubStatus && <p role="status" className="px-4 py-2 text-[10px] text-slate-300">{githubStatus}</p>}
        {collaborationStatus && <p role="status" className="px-4 py-2 text-[10px] text-emerald-100/80">{collaborationStatus}</p>}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside className="hidden w-[190px] shrink-0 lg:block border-r border-white/[0.07] bg-[#101117]">
            <FileExplorer />
          </aside>
          <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 sm:p-5">
          <div
            onDragOver={(event) => { event.preventDefault(); setIsDraggingFile(true); }}
            onDragLeave={() => setIsDraggingFile(false)}
            onDrop={(event) => {
              event.preventDefault();
              void handleImportFiles(event.dataTransfer.files);
            }}
            className={`rounded-2xl border border-dashed p-4 transition ${isDraggingFile ? 'border-purple-400 bg-purple-500/10' : 'border-white/10 bg-white/5'}`}
          >
            <div className="mb-2 flex items-center gap-2 text-purple-200">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-[0.2em]">Importar documento</span>
            </div>
            <p className="text-sm text-slate-300">Arrastra un PDF, una foto, DOCX, PPTX, XLSX o CSV para editarlo.</p>
            <button type="button" onClick={() => importInputRef.current?.click()} disabled={isImporting}
              className="mt-3 rounded-xl border border-violet-400/25 bg-violet-500/15 px-4 py-3 text-sm text-violet-100">
              {isImporting ? 'Importando…' : 'Elegir archivo'}
            </button>
            <button type="button" className="ml-2 mt-3 rounded-xl border border-white/15 px-3 py-3 text-sm" onClick={() => openStudio()}>PDF y fotos</button>
          </div>

          <div className="rounded-2xl border border-purple-500/20 bg-purple-500/10 p-4">
            <div className="mb-2 flex items-center gap-2 text-purple-200">
              <Sparkles className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-[0.2em]">Plantillas rápidas</span>
            </div>
            <p className="text-sm text-slate-300">Inicia un proyecto con una plantilla lista para editar.</p>
          </div>

          <div className="grid gap-3">
            {QUICK_STARTERS.map((starter) => (
              <button
                key={starter.id}
                type="button"
                onClick={() => applyTemplate(starter)}
                className="rounded-2xl border border-white/10 bg-white/5 p-4 text-left transition hover:border-purple-500/30 hover:bg-purple-500/10"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm font-medium text-white">{starter.name}</span>
                  <span className="rounded-full border border-purple-500/20 bg-purple-500/10 px-2 py-0.5 text-[9px] uppercase tracking-[0.12em] text-purple-200">
                    {starter.type === 'web' ? 'Web' : starter.path.startsWith('presentaciones/') ? 'PPTX' : starter.path.startsWith('hojas-calculo/') ? 'Excel' : 'Word'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{starter.path}</p>
              </button>
            ))}
          </div>
          </section>
        </div>
        {githubDialogOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
            <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 id="github-import-title" className="text-sm font-semibold text-white">Importar desde GitHub</h2>
                  <p className="mt-1 text-[11px] text-slate-400">Repositorio público o privado con autorización GitHub vinculada.</p>
                </div>
                <button type="button" onClick={() => setGithubDialogOpen(false)} className="text-lg text-slate-400 hover:text-white" aria-label="Cerrar">×</button>
              </div>
              <label htmlFor="github-repository-url" className="mb-1.5 block text-[11px] text-slate-300">URL del repositorio</label>
              <input
                id="github-repository-url"
                type="url"
                value={githubRepositoryUrl}
                onChange={(event) => setGithubRepositoryUrl(event.target.value)}
                placeholder="https://github.com/owner/repository"
                autoComplete="url"
                className="w-full rounded-xl border border-white/10 bg-[#0a0a0c] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-purple-500/50"
              />
              <p className="mt-2 text-[10px] leading-5 text-slate-500">
                Se importan hasta 120 archivos de texto (2.5 MB en total). Los archivos de entorno/secretos se excluyen y no se ejecuta ni instala ningún paquete automáticamente.
              </p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => void handleConnectGithub()} disabled={githubBusy} className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50">
                  <Github className="h-3.5 w-3.5" /> Conectar GitHub
                </button>
                <button type="button" onClick={() => void handleGithubImport()} disabled={githubBusy || !githubRepositoryUrl.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50">
                  {githubBusy ? 'Importando...' : 'Importar repositorio'}
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#090b12] text-white">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between py-1.5 [&_button]:min-h-9 [&_button]:min-w-9 gap-2 border-b border-white/[0.07] bg-[#17171e] px-3 sm:gap-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-violet-500/15 text-sm font-bold text-violet-300">Y</div>
          <div className="hidden min-w-0 lg:block">
            <p className="text-[9px] leading-3 text-slate-500">Proyecto</p>
            <p className="max-w-48 truncate text-[11px] font-medium text-slate-200">
              {githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleChat}
            disabled={!onToggleChat}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            aria-label={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
            title={isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}
          >
            {isChatCollapsed ? <PanelLeftOpen size={13} /> : <PanelLeftClose size={13} />}
            <span className="hidden xl:inline">{isChatCollapsed ? 'Mostrar chat' : 'Ocultar chat'}</span>
          </button>
        </div>

        <nav className="order-last flex w-full items-center justify-center rounded-md md:order-none md:w-auto border border-white/[0.07] bg-[#101116] p-0.5" aria-label="Vistas del área de trabajo">
          {TAB_ITEMS.slice(0, 2).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setWorkspacePanelTab(tab.key)}
              aria-current={workspacePanelTab === tab.key ? 'page' : undefined}
              className={cn(
                'whitespace-nowrap rounded px-2.5 py-1.5 text-[10px] transition sm:px-3',
                workspacePanelTab === tab.key
                  ? 'bg-[#292a34] text-white'
                  : 'text-slate-400 hover:text-white',
              )}
            >
              {tab.key === 'code' ? 'Editar' : tab.label}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 items-center justify-end gap-1">
            <AdvancedCanvasButton />
          <button
            type="button"
            onClick={() => githubRepo ? void handleGithubCommit() : setGithubDialogOpen(true)}
            disabled={githubBusy}
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50 lg:inline-flex"
            title={githubRepo ? `Sincronizar ${githubRepo.owner}/${githubRepo.repository}` : 'Sincronizar con GitHub'}
          >
            <RefreshCw size={12} className={githubBusy ? 'animate-spin' : ''} />
            {githubBusy ? 'Sincronizando…' : 'Sincronizar'}
          </button>
          <button
            type="button"
            onClick={() => setGithubDialogOpen(true)}
            disabled={githubBusy}
            className="hidden items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50 xl:inline-flex"
          >
            <Github size={12} /> Repositorio Git
          </button>
          <button
            type="button"
            onClick={() => void handleShareArtifact()}
            disabled={githubBusy}
            aria-label="Compartir proyecto"
            title="Compartir proyecto"
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
          >
            <Share2 size={12} /><span className="hidden 2xl:inline">Compartir</span>
          </button>
          <button
            type="button"
            onClick={() => setWorkspacePanelTab('exports')}
            aria-label="Exportar proyecto"
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] px-2 py-1.5 text-[10px] text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <Download size={12} /><span className="hidden sm:inline">Exportar</span>
          </button>
          <button
            type="button"
            onClick={onToggleFullIde}
            disabled={!onToggleFullIde}
            className="hidden items-center gap-1.5 whitespace-nowrap rounded-md border border-violet-400/25 bg-violet-400/10 px-2 py-1.5 text-[10px] text-violet-100 transition hover:bg-violet-400/20 lg:inline-flex disabled:opacity-50"
            aria-pressed={isFullIdeMode}
          >
            {isFullIdeMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
            {isFullIdeMode ? 'Salir del IDE' : 'Modo IDE completo'}
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={isImporting}
            title={isImporting ? 'Importando…' : 'Importar archivos'}
            aria-label="Importar archivos"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
          >
            <FolderOpen size={14} />
          </button>
          <button
            type="button"
            onClick={() => {
              setIsWorkspaceOpen(false);
              onCloseWorkspace?.();
            }}
            aria-label="Cerrar Workspace"
            title="Cerrar Workspace"
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X size={14} />
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".pdf,.docx,.pptx,.xlsx,.csv,.html,.md,.txt,.jpg,.jpeg,.png,.webp"
            className="hidden"
            onChange={(event) => void handleImportFiles(event.target.files)}
          />
        </div>
      </header>

      <div
        onDragOver={(event) => { event.preventDefault(); setIsDraggingFile(true); }}
        onDragLeave={() => setIsDraggingFile(false)}
        onDrop={(event) => {
          event.preventDefault();
          void handleImportFiles(event.dataTransfer.files);
        }}
        className="border-b border-white/5 bg-[#0d0d12]"
      >
        {isDraggingFile && (
          <div className="border-b border-purple-500/30 bg-purple-500/10 px-3 py-2 text-center text-[10px] uppercase tracking-[0.22em] text-purple-100">
            Suelta el archivo para importarlo al Workspace
          </div>
        )}
        {githubStatus && (
          <div className="border-b border-white/5 px-3 py-2 text-[10px] text-slate-300" role="status">
            {githubStatus}
          </div>
        )}
        {collaborationStatus && (
          <div className="border-b border-white/5 px-3 py-2 text-[10px] text-emerald-100/80" role="status">
            {collaborationStatus}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden bg-[#101116]">
        {workspacePanelTab === 'code' && drawerOpen && (
          <aside className="hidden w-[190px] shrink-0 border-r border-white/[0.07] bg-[#101117] xl:block">
            <FileExplorer />
          </aside>
        )}
        {workspacePanelTab === 'preview' && drawerOpen && (
          <aside className="hidden w-[210px] shrink-0 border-r border-white/[0.07] bg-[#101117] xl:block">
            <div className="h-full overflow-hidden">
              <FileExplorer />
            </div>
          </aside>
        )}
        {workspacePanelTab === 'exports' && drawerOpen && (
          <aside className="hidden w-[190px] shrink-0 border-r border-white/[0.07] bg-[#101117] lg:block">
            <FileExplorer />
          </aside>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">
          {workspacePanelTab === 'preview' && (
            <div className="flex h-full flex-col overflow-hidden bg-[#0a0a0c]">
              <div className="flex items-center justify-between border-b border-white/5 bg-[#0d0d12] px-3 py-2">
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-slate-400">
                  <MonitorPlay className="h-3.5 w-3.5 text-purple-300" />
                  Vista previa
                </div>
                {previewSupportsStyles && design === 'classic' && (
                  <select
                    value={previewStyle}
                    onChange={(event) => setPreviewStyle(event.target.value as typeof previewStyle)}
                    aria-label="Estilo de vista previa"
                    className="rounded-lg border border-white/10 bg-[#0a0a0c] px-2 py-1 text-[10px] text-slate-200 outline-none"
                  >
                    {PREVIEW_STYLES.map((style) => (
                      <option key={style.key} value={style.key}>{style.label}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/10 bg-[#11141e] px-3 py-2 text-xs text-white [&>*]:shrink-0 [&>button]:rounded-lg [&>button]:bg-white/10 [&>button]:px-3 [&>button]:py-2 [&>select]:rounded-lg [&>select]:bg-slate-800 [&>select]:p-2">
                <button type="button" aria-pressed={editing} onClick={() => edit(editing ? '' : liveArtifact.id)}>{editing ? 'Solo vista' : isSheetArtifact ? 'Editar celdas' : 'Editar en vivo'}</button>
                {canRequestEdit && <button type="button" aria-expanded={requestId === liveArtifact.id}
                  onClick={() => setRequestId(requestId === liveArtifact.id ? '' : liveArtifact.id)}>Pedir cambio</button>}
                <select value={design} aria-label="Diseño" onChange={e => customize({design:e.target.value as Design})}>
                  {Object.entries(designs).map(([id,theme]) => <option key={id} value={id}>{theme.name}</option>)}
                </select>
                {(isDeckArtifact || liveArtifact.type==='web') && <select value={transition} aria-label="Transición" onChange={e => customize({transition:e.target.value as Transition})}>
                  {Object.entries(transitions).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
                </select>}
                {liveArtifact.type==='web' && <button type="button" onClick={() => setCompact(!compact)}>{compact?'Escritorio':'Móvil'}</button>}
                {!collaboration && <button type="button" onClick={() => openStudio()}>PDF y fotos</button>}
              </div>
              {canRequestEdit && requestId === liveArtifact.id && (
                <RequestEdit key={liveArtifact.id} fileId={liveArtifact.id} name={liveArtifact.name} />
              )}
              {fields.length > 0 && !collaboration && (
                <details key={liveArtifact.id} className="max-h-[65%] shrink-0 overflow-y-auto border-b border-violet-400/20 bg-violet-400/[0.07] text-violet-100">
                  <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Rellenar plantilla · {fields.length} campos</summary>
                  <form
                    className="grid gap-3 px-4 pb-4 sm:grid-cols-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const data = new FormData(event.currentTarget);
                      const values = new Map(fields.map((field, index) => [field, String(data.get('field_' + index) ?? '')]));
                      const content = fillTemplate(liveArtifact.content, values);
                      if (content === liveArtifact.content) return;
                      applyTemplate({
                        name: liveArtifact.name + ' · Copia', type: 'document', language: 'markdown',
                        path: liveArtifact.path, content,
                      });
                    }}
                  >
                    {fields.map((field, index) => (
                      <label key={field} className="min-w-0 text-xs">
                        {field}
                        <input type="text" name={'field_' + index} maxLength={280} autoComplete="off"
                          className="mt-1 block min-h-11 w-full rounded-xl border border-violet-300/20 bg-black/20 px-3 text-base text-white outline-none focus:border-violet-300" />
                      </label>
                    ))}
                    <button type="submit" className="min-h-11 rounded-xl bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-500 sm:col-span-2">
                      Crear una copia con los datos
                    </button>
                  </form>
                </details>
              )}
              <div className={editing && !isSheetArtifact ? 'grid min-h-0 flex-1 grid-rows-[38%_62%] overflow-hidden xl:grid-cols-[40%_60%] xl:grid-rows-1' : 'min-h-0 flex-1 overflow-hidden'}>
                {editing && !isSheetArtifact && <SourceEditor key={liveArtifact.id} index={slideNumber} navigate={navigate} value={liveArtifact.content} change={updateActiveFile} kind={isDeckArtifact?'slide':liveArtifact.type==='web'?'web':'document'} />}
                <div className="h-full min-h-0 min-w-0 overflow-hidden">
                {isSheetArtifact ? (
                  editing ? <SheetEditor key={liveArtifact.id} value={liveArtifact.content} change={updateActiveFile} design={design}/> :
                  <SpreadsheetPreview design={design} key={liveArtifact.id} content={liveArtifact.content} title={liveArtifact.name} />
                ) : projectHasRunnableApp ? (
                  <WebContainerRunner
                    files={workspaceFiles}
                    projectName={githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
                  />
                ) : deckPreview && deckPreview.slides.length > 0 ? (
                  <SlideDeckPreview page={slideNumber} navigate={navigate} dark={designs[design].dark} accent={designs[design].glow} effect={transition} key={liveArtifact.id} content={liveArtifact.content} title={liveArtifact.name} />
                ) : (
                  <iframe
                    title="Workspace preview"
                    style={{maxWidth: compact && liveArtifact.type === 'web' ? 390 : undefined,margin:'0 auto'}}
                    key={previewReloadKey}
                    srcDoc={previewDoc}
                    className="h-full w-full border-0 bg-[#0a0a0c]"
                    ref={previewFrame}
                    referrerPolicy="no-referrer"
                    sandbox={liveArtifact.type === 'web' ? 'allow-scripts' : ''}
                  />
                )}
                </div>
              </div>

              {liveArtifact.type === 'web' && (
                <div className="border-t border-white/5 bg-[#090b12] p-2">
                  <div className="mb-2 flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-purple-300">
                    <Terminal className="h-3.5 w-3.5" />
                    Consola / Registros
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto rounded-xl border border-white/10 bg-[#0a0a0c] p-2 text-[11px] text-slate-200">
                    {consoleLogs.length === 0 ? (
                      <p className="text-slate-500">Sin errores capturados.</p>
                    ) : (
                      consoleLogs.map((log) => (
                        <div key={log.id} className={cn('rounded-md px-2 py-1', log.level === 'error' ? 'bg-red-500/10 text-red-200' : 'bg-white/5 text-slate-200')}>
                          {log.level === 'error' ? '[ERROR]' : '[LOG]'} {log.message}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {workspacePanelTab === 'code' && (
            <div className="flex h-full min-w-0 overflow-hidden bg-[#0d0d12]">
              <section className="flex min-w-0 flex-1 flex-col overflow-hidden border-r border-white/[0.07]">
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#17171e] px-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Code2 className="h-3.5 w-3.5 shrink-0 text-violet-300" />
                    <span className="text-[10px] font-medium text-slate-300">Editor</span>
                    <button
                      type="button"
                      onClick={() => setDrawerOpen((open) => !open)}
                      title={drawerOpen ? 'Ocultar explorador' : 'Mostrar explorador'}
                      aria-label={drawerOpen ? 'Ocultar explorador' : 'Mostrar explorador'}
                      className="hidden rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-white xl:inline-flex"
                    >
                      <FolderOpen size={13} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-500">{liveArtifact.language}</span>
                    <button
                      type="button"
                      onClick={handleOpenImageModal}
                      className="rounded p-1 text-slate-500 transition hover:bg-white/[0.06] hover:text-violet-200"
                      aria-label="Generar imagen para el texto seleccionado"
                      title="Generar imagen para el texto seleccionado"
                    >
                      <Sparkles size={12} />
                    </button>
                  </div>
                </div>
                <div className="flex h-8 shrink-0 items-stretch overflow-x-auto border-b border-white/[0.06] bg-[#14151b]">
                  {workspaceFiles.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => setActiveWorkspaceFile(file.id)}
                      className={cn(
                        'flex max-w-48 shrink-0 items-center gap-2 border-r border-white/[0.05] px-3 text-[10px] transition',
                        file.id === activeWorkspaceFile
                          ? 'border-t-2 border-t-violet-400 bg-[#1e1f27] text-white'
                          : 'border-t-2 border-t-transparent text-slate-500 hover:bg-white/[0.03] hover:text-slate-300',
                      )}
                      title={file.path}
                    >
                      <span className="truncate">{file.path}</span>
                      {file.isModified && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-300" />}
                    </button>
                  ))}
                </div>
                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <CodeEditor onEdit={updateActiveFile} readOnly={false} inputRef={textareaRef} onSelection={handleSelection} />
                  {ghostMenu.visible && (
                    <div
                      className="absolute z-20 flex gap-1 rounded-lg border border-white/10 bg-[#17171e] p-1 shadow-xl"
                      style={{ left: ghostMenu.x, top: ghostMenu.y }}
                    >
                      {[
                        { label: 'Reescribir', action: 'rewrite' },
                        { label: 'Traducir', action: 'translate' },
                        { label: 'Expandir', action: 'expand' },
                        { label: 'Corregir', action: 'fix' },
                      ].map((option) => (
                        <button
                          key={option.action}
                          type="button"
                          onClick={() => runGhostAction(option.action as 'rewrite' | 'translate' | 'expand' | 'fix')}
                          className="rounded px-2 py-1 text-[9px] text-slate-300 transition hover:bg-violet-500/15 hover:text-white"
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="hidden min-w-[260px] flex-1 flex-col overflow-hidden bg-[#0b0c11] lg:flex">
                <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#17171e] px-3">
                  <div className="flex items-center gap-2 text-[10px] font-medium text-slate-300">
                    <MonitorPlay className="h-3.5 w-3.5 text-violet-300" />
                    Vista previa en vivo
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="hidden items-center gap-1 text-[9px] text-emerald-300 sm:inline-flex">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> En vivo
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewReloadKey((key) => key + 1)}
                      title="Actualizar vista previa"
                      aria-label="Actualizar vista previa"
                      className="rounded p-1 text-slate-500 hover:bg-white/[0.06] hover:text-white"
                    >
                      <RefreshCw size={12} />
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden bg-white">
                  {workspaceFiles.some((file) => file.path.replace(/\\/g, '/') === 'package.json') ? (
                    <WebContainerRunner
                      files={workspaceFiles}
                      projectName={githubRepo ? `${githubRepo.owner}/${githubRepo.repository}` : liveArtifact.name}
                    />
                  ) : (
                    <iframe
                      title="Workspace live preview"
                      key={previewReloadKey}
                      srcDoc={previewDoc}
                      className="h-full w-full border-0"
                      ref={previewFrame}
                    referrerPolicy="no-referrer"
                    sandbox={liveArtifact.type === 'web' ? 'allow-scripts' : ''}
                    />
                  )}
                </div>
                <div className="max-h-28 shrink-0 overflow-auto border-t border-white/[0.07] bg-[#101116] px-3 py-2 font-mono text-[10px]">
                  <div className="mb-1.5 flex items-center gap-1.5 text-[9px] uppercase tracking-[0.14em] text-slate-500">
                    <Terminal size={12} /> Terminal / Consola
                  </div>
                  {consoleLogs.length === 0 ? (
                    <p className="text-slate-600">Vista previa lista. Aún no hay registros.</p>
                  ) : (
                    <div className="space-y-1">
                      {consoleLogs.slice(-8).map((log) => (
                        <div key={log.id} className={log.level === 'error' ? 'text-red-300' : 'text-slate-400'}>
                          {log.level === 'error' ? '[ERROR]' : '[LOG]'} {log.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {workspacePanelTab === 'exports' && (
            <div className="h-full overflow-y-auto bg-[#0a0a0c] px-5 py-5 text-slate-200">
              <div className="mx-auto my-auto flex w-full max-w-2xl flex-col gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-purple-300">
                  <FileText className="h-3.5 w-3.5" />
                  Exportar
                </div>
                <p className="mb-4 text-sm text-slate-400">
                  {liveArtifact.content.trim().split(/\s+/).filter(Boolean).length} palabras · {liveArtifact.content.length} caracteres
                </p>
                <details className="mb-4 rounded-xl border border-white/10 text-sm text-violet-100">
                  <summary className="cursor-pointer p-3">Crear desde una plantilla</summary>
                  <div className="grid gap-2 p-2 pt-0 sm:grid-cols-2">
                    {OFFICE_STARTERS.map((starter) => (
                      <button type="button" key={starter.id} className="rounded-lg bg-violet-500/15 p-3 text-left hover:bg-violet-500/25"
                        onClick={() => applyTemplate(starter)}>
                        {starter.name}
                      </button>
                    ))}
                  </div>
                </details>
                {exportNotice && (
                  <p
                    role="status"
                    className="mb-4 rounded-lg border border-purple-400/20 bg-purple-500/10 px-3 py-2 text-xs leading-5 text-purple-100"
                  >
                    {exportNotice}
                  </p>
                )}

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-purple-500/30 bg-purple-500/10 px-4 py-2.5 text-sm font-medium text-purple-100 transition hover:bg-purple-500/20"
                  >
                    <Copy className="h-4 w-4" />
                    {copied ? 'Copiado' : 'Copiar contenido'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPdf()}
                    disabled={isExportingPdf}
                    aria-busy={isExportingPdf}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" />
                    {isExportingPdf ? 'Generando PDF…' : 'Exportar PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDocx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar Word (.docx)
                  </button>
                  <button
                    type="button"
                    onClick={handleExportHtml}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar HTML
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPptx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar PowerPoint
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportXlsx()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Exportar Excel (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/10"
                  >
                    <Download className="h-4 w-4" />
                    Descargar archivo
                  </button>
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#0d0d12] p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Contenido</span>
                  {!collaboration && history.versions.length > 1 && (
                    <div className="flex items-center gap-2" aria-label="Historial de esta sesión">
                      <button type="button" disabled={history.index === 0} onClick={() => handleVersionStep(-1)}
                        className="rounded-lg border border-white/10 p-2.5 disabled:opacity-40" aria-label="Restaurar versión anterior">
                        <ChevronLeft size={16} />
                      </button>
                      <span aria-live="polite">Versión {history.index + 1} de {history.versions.length}</span>
                      <button type="button" disabled={history.index + 1 === history.versions.length} onClick={() => handleVersionStep(1)}
                        className="rounded-lg border border-white/10 p-2.5 disabled:opacity-40" aria-label="Restaurar versión siguiente">
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  aria-label="Contenido que se exportará"
                  value={liveArtifact.content}
                  onChange={(event) => updateActiveFile(event.target.value)}
                  spellCheck={false}
                  className="h-44 w-full resize-none rounded-xl border border-white/10 bg-[#0a0a0c] p-3 text-base sm:text-[12px] leading-6 text-slate-200 outline-none focus:border-purple-500/50"
                />
              </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {githubDialogOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="github-import-title">
          <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="github-import-title" className="text-sm font-semibold text-white">Importar desde GitHub</h2>
                <p className="mt-1 text-[11px] text-slate-400">Repositorio público o privado con autorización GitHub vinculada.</p>
              </div>
              <button type="button" onClick={() => setGithubDialogOpen(false)} className="text-lg text-slate-400 hover:text-white" aria-label="Cerrar">×</button>
            </div>
            <label htmlFor="github-repository-url" className="mb-1.5 block text-[11px] text-slate-300">URL del repositorio</label>
            <input
              id="github-repository-url"
              type="url"
              value={githubRepositoryUrl}
              onChange={(event) => setGithubRepositoryUrl(event.target.value)}
              placeholder="https://github.com/owner/repository"
              autoComplete="url"
              className="w-full rounded-xl border border-white/10 bg-[#0a0a0c] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-purple-500/50"
            />
            <p className="mt-2 text-[10px] leading-5 text-slate-500">
              Se importan hasta 120 archivos de texto (2.5 MB en total). Los archivos de entorno/secretos se excluyen y no se ejecuta ni instala ningún paquete automáticamente.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleConnectGithub()}
                disabled={githubBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
              >
                <Github className="h-3.5 w-3.5" />
                Conectar GitHub
              </button>
              <button
                type="button"
                onClick={() => void handleGithubImport()}
                disabled={githubBusy || !githubRepositoryUrl.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-medium text-white hover:bg-purple-500 disabled:opacity-50"
              >
                {githubBusy ? 'Importando...' : 'Importar repositorio'}
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {imageModal.open && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-purple-500/20 bg-[#0c0d13] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-[0.18em] text-purple-300">Generar ilustración</p>
              <button type="button" onClick={() => setImageModal((current) => ({ ...current, open: false }))} className="text-sm text-slate-400 hover:text-white">×</button>
            </div>
            <p className="mb-3 text-sm text-slate-300">Se insertará una imagen markdown justo debajo del párrafo seleccionado.</p>
            <textarea
              value={imageModal.prompt}
              onChange={(event) => setImageModal((current) => ({ ...current, prompt: event.target.value }))}
              className="h-24 w-full resize-none rounded-xl border border-white/10 bg-[#0a0a0c] p-3 text-sm text-slate-200 outline-none focus:border-purple-500/40"
            />
            <div className="mt-3 flex items-center gap-2">
              <label className="text-[10px] uppercase tracking-[0.18em] text-slate-400">Estilo</label>
              <select
                value={imageModal.style}
                onChange={(event) => setImageModal((current) => ({ ...current, style: event.target.value as 'Academic' | 'Photography' | 'Illustration' | 'Editorial' }))}
                className="rounded-lg border border-white/10 bg-[#0a0a0c] px-2 py-1 text-[11px] text-slate-200 outline-none"
              >
                <option value="Academic">Académico</option>
                <option value="Photography">Fotografía</option>
                <option value="Illustration">Ilustración</option>
                <option value="Editorial">Editorial</option>
              </select>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setImageModal((current) => ({ ...current, open: false }))} className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-slate-200">Cancelar</button>
              <button type="button" disabled={isGeneratingImage} onClick={handleCreateIllustration} className="rounded-lg border border-purple-500/30 bg-purple-500/10 px-3 py-2 text-sm text-purple-100 disabled:opacity-60">
                {isGeneratingImage ? 'Generando...' : 'Crear imagen'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
