import { NextRequest, NextResponse } from 'next/server';
import {
  artifactFilenameFor,
  slugifyArtifactTitle,
  type ArtifactKind,
} from '@/lib/artifacts';
import {
  renderDocxBuffer,
  renderPdfBuffer,
  renderPptxBuffer,
  renderXlsxBuffer,
} from '@/lib/artifact-render';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type ExportKind = 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'web' | 'markdown';

function normalizeExportKind(value: unknown): ExportKind | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim().toLowerCase();
  if (raw === 'pdf') return 'pdf';
  if (raw === 'docx' || raw === 'doc' || raw === 'word') return 'docx';
  if (raw === 'pptx' || raw === 'ppt' || raw === 'powerpoint') return 'pptx';
  if (raw === 'xlsx' || raw === 'xls' || raw === 'excel') return 'xlsx';
  if (raw === 'web' || raw === 'html') return 'web';
  if (raw === 'markdown' || raw === 'md') return 'markdown';
  return null;
}

function asciiFilename(filename: string): string {
  return filename
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/["\\]/g, '')
    .trim() || 'documento';
}

function contentDisposition(filename: string): string {
  const ascii = asciiFilename(filename);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function toBinaryBody(buffer: Buffer): Uint8Array {
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

export async function POST(req: NextRequest) {
  try {
    if (Number(req.headers.get('content-length')) > 2_500_000) {
      return NextResponse.json({ success: false, error: 'Solicitud demasiado extensa.' }, { status: 413 });
    }
    const body = (await req.json().catch(() => null)) as {
      kind?: unknown;
      title?: unknown;
      content?: unknown;
    } | null;
    if (!body) {
      return NextResponse.json({ success: false, error: 'Solicitud inválida.' }, { status: 400 });
    }

    const kind = normalizeExportKind(body.kind);
    if (!kind) {
      return NextResponse.json(
        { success: false, error: 'Formato de exportación no soportado. Usa PDF, DOCX, PPTX, XLSX, HTML o Markdown.' },
        { status: 400 },
      );
    }

    const title = typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 140)
      : 'Documento';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!content) {
      return NextResponse.json({ success: false, error: 'El artefacto está vacío.' }, { status: 400 });
    }
    if (content.length > 400_000) {
      return NextResponse.json({ success: false, error: 'El contenido es demasiado extenso para exportarlo.' }, { status: 413 });
    }

    if (kind === 'web' || kind === 'markdown') {
      const isWeb = kind === 'web';
      const ext = isWeb ? 'html' : 'md';
      const filename = isWeb
        ? 'index.html'
        : artifactFilenameFor('markdown' as ArtifactKind, title);
      const mime = isWeb ? 'text/html; charset=utf-8' : 'text/markdown; charset=utf-8';
      return new NextResponse(content, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Content-Disposition': contentDisposition(filename),
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'X-Artifact-Filename': encodeURIComponent(filename),
          'X-Artifact-Slug': slugifyArtifactTitle(title, 'documento'),
          'X-Artifact-Ext': ext,
        },
      });
    }

    let buffer: Buffer;
    let filename: string;
    let mime: string;

    if (kind === 'pdf') {
      buffer = renderPdfBuffer({ title, content });
      filename = artifactFilenameFor('pdf', title);
      mime = 'application/pdf';
    } else if (kind === 'docx') {
      buffer = await renderDocxBuffer({ title, content });
      filename = artifactFilenameFor('docx', title);
      mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    } else if (kind === 'xlsx') {
      buffer = renderXlsxBuffer({ title, content });
      filename = artifactFilenameFor('xlsx', title);
      mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    } else {
      buffer = await renderPptxBuffer({ title, content });
      filename = artifactFilenameFor('pptx', title);
      mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    }

    if (!buffer || buffer.length === 0) {
      throw new Error('El archivo generado está vacío.');
    }

    return new NextResponse(toBinaryBody(buffer), {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(buffer.length),
        'Content-Disposition': contentDisposition(filename),
        'Cache-Control': 'no-store',
        'X-Artifact-Filename': encodeURIComponent(filename),
      },
    });
  } catch (error) {
    const tooLarge = error instanceof RangeError;
    console.warn('[Artifacts Export]', error instanceof Error ? error.name : 'Error');
    return NextResponse.json(
      { success: false, error: tooLarge ? 'Divide el contenido en archivos más pequeños.' : 'No se pudo exportar el archivo.' },
      { status: tooLarge ? 413 : 500 },
    );
  }
}
