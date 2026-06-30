export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  return new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function initials(name: string | null | undefined, email?: string): string {
  if (name) return name.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  if (email) return email.slice(0, 2).toUpperCase();
  return '??';
}

import { FileImage, FileText, FileType, FileVideo, FileAudio, FileArchive, File, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  image: FileImage, pdf: FileType, text: FileText, video: FileVideo, audio: FileAudio, zip: FileArchive, default: File,
};
export function fileIcon(mime: string): LucideIcon {
  if (mime.startsWith('image/')) return ICONS.image;
  if (mime === 'application/pdf') return ICONS.pdf;
  if (mime.startsWith('text/') || mime === 'application/json') return ICONS.text;
  if (mime.startsWith('video/')) return ICONS.video;
  if (mime.startsWith('audio/')) return ICONS.audio;
  if (mime.includes('zip') || mime.includes('compressed')) return ICONS.zip;
  return ICONS.default;
}

/**
 * Render descriptor sent by GET /files: the live size limit and the map of
 * renderable mime types → viewer category ('image'|'pdf'|'text'|'video').
 */
export interface RenderInfo {
  max_render_bytes: number;
  categories: Record<string, string>;
}

/**
 * Which in-browser viewer (if any) applies to a file, mirroring the backend's
 * is_renderable() gate: a known renderable format, within the current size
 * limit, and not client-encrypted. Returns the category, or null if the file
 * can't be previewed. The backend re-checks before serving the bytes.
 */
export function renderCategory(
  file: { mime_type: string; size_bytes: number; client_encrypted: boolean },
  render: RenderInfo | null
): string | null {
  if (!render || file.client_encrypted) return null;
  if (file.size_bytes > render.max_render_bytes) return null;
  return render.categories[file.mime_type] ?? null;
}

/** Browser-side SHA-256 of a File/Blob, hex. Needed for upload dedup. */
export async function sha256Hex(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
