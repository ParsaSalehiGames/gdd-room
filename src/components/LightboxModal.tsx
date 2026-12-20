import React, { useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Copy, Check } from 'lucide-react';

export interface LightboxImage {
  src: string;
  title: string;
  relPath?: string;
}

interface Props {
  images: LightboxImage[];
  initialIndex: number;
  onClose: () => void;
}

export function LightboxModal({ images, initialIndex, onClose }: Props) {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState(false);

  const current = images[index];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && images.length > 1) {
        setIndex((i) => (i + 1) % images.length);
        setZoom(1);
      }
      if (e.key === 'ArrowLeft' && images.length > 1) {
        setIndex((i) => (i - 1 + images.length) % images.length);
        setZoom(1);
      }
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)));
      if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [images.length, onClose]);

  if (!current) return null;

  const copyPath = () => {
    if (!current.relPath) return;
    navigator.clipboard?.writeText(current.relPath);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div
      className="modal-backdrop"
      style={{ background: 'rgba(6, 6, 6, 0.9)', zIndex: 100, padding: 0 }}
      onClick={onClose}
    >
      <div
        style={{
          position: 'fixed',
          top: 14,
          left: 18,
          right: 18,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          zIndex: 102,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            background: 'rgba(20, 20, 18, 0.85)',
            border: '1px solid rgba(255,255,255,0.14)',
            padding: '6px 12px',
            borderRadius: 999,
            color: '#f3f2ed',
            fontSize: 12.5,
            pointerEvents: 'auto',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <span>{current.title}</span>
          {images.length > 1 && (
            <span style={{ opacity: 0.6, fontFamily: 'var(--font-mono)' }}>
              {index + 1}/{images.length}
            </span>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'auto',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            className="btn sm"
            style={{ background: 'rgba(20,20,18,0.88)', color: '#fff' }}
            onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}
            title="Zoom out (-)"
          >
            <ZoomOut size={14} />
          </button>
          <span
            className="badge"
            style={{ background: 'rgba(20,20,18,0.88)', color: '#fff', fontFamily: 'var(--font-mono)' }}
          >
            {Math.round(zoom * 100)}%
          </span>
          <button
            className="btn sm"
            style={{ background: 'rgba(20,20,18,0.88)', color: '#fff' }}
            onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
            title="Zoom in (+)"
          >
            <ZoomIn size={14} />
          </button>
          {current.relPath && (
            <button
              className="btn sm"
              style={{ background: 'rgba(20,20,18,0.88)', color: '#fff' }}
              onClick={copyPath}
              title="Copy relative path"
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          )}
          <button
            className="btn sm"
            style={{ background: 'rgba(20,20,18,0.88)', color: '#fff' }}
            onClick={onClose}
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {images.length > 1 && (
        <>
          <button
            className="btn"
            style={{
              position: 'fixed',
              left: 18,
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 102,
              background: 'rgba(20,20,18,0.85)',
              color: '#fff',
              padding: '10px 12px',
              borderRadius: 999,
            }}
            onClick={(e) => {
              e.stopPropagation();
              setIndex((i) => (i - 1 + images.length) % images.length);
              setZoom(1);
            }}
            title="Previous (Left Arrow)"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            className="btn"
            style={{
              position: 'fixed',
              right: 18,
              top: '50%',
              transform: 'translateY(-50%)',
              zIndex: 102,
              background: 'rgba(20,20,18,0.85)',
              color: '#fff',
              padding: '10px 12px',
              borderRadius: 999,
            }}
            onClick={(e) => {
              e.stopPropagation();
              setIndex((i) => (i + 1) % images.length);
              setZoom(1);
            }}
            title="Next (Right Arrow)"
          >
            <ChevronRight size={20} />
          </button>
        </>
      )}

      <div
        style={{
          width: '100vw',
          height: '100vh',
          display: 'grid',
          placeItems: 'center',
          overflow: 'auto',
          padding: 56,
        }}
      >
        <img
          src={current.src}
          alt={current.title}
          onClick={(e) => {
            e.stopPropagation();
            setZoom((z) => (z === 1 ? 1.75 : 1));
          }}
          style={{
            maxWidth: zoom === 1 ? '90vw' : 'none',
            maxHeight: zoom === 1 ? '84vh' : 'none',
            transform: zoom === 1 ? 'none' : `scale(${zoom})`,
            transformOrigin: 'center center',
            borderRadius: 10,
            boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
            cursor: zoom === 1 ? 'zoom-in' : 'zoom-out',
            transition: 'transform 0.14s ease',
          }}
        />
      </div>
    </div>
  );
}
