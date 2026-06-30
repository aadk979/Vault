'use client';

import { X } from 'lucide-react';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="modal-overlay" onMouseDown={onClose}>
      <div className="modal" style={wide ? { maxWidth: 640 } : undefined} onMouseDown={(e) => e.stopPropagation()}>
        <div className="row between" style={{ marginBottom: 20 }}>
          <h3 className="title-lg">{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
