'use client';

import { fileIcon } from '@/lib/format';

export function FileIcon({ mime, size = 24 }: { mime: string; size?: number }) {
  const Icon = fileIcon(mime);
  return <Icon size={size} strokeWidth={1.5} />;
}
