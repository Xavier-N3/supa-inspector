'use client';
import { useCallback, useEffect, useState } from 'react';

export function usePaneWidth(key: string, initial: number, min: number, max: number) {
  const [w, setW] = useState(initial);
  useEffect(() => {
    const v = Number(localStorage.getItem(`si.pane.${key}`));
    if (v >= min && v <= max) setW(v);
  }, [key, min, max]);
  const set = useCallback((v: number) => {
    const c = Math.min(max, Math.max(min, v));
    setW(c);
    localStorage.setItem(`si.pane.${key}`, String(Math.round(c)));
  }, [key, min, max]);
  return [w, set] as const;
}

export function Splitter({ onResize, width, invert, label }: { onResize: (w: number) => void; width: number; invert?: boolean; label: string }) {
  const [drag, setDrag] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX, startW = width;
    setDrag(true);
    const move = (ev: PointerEvent) => onResize(startW + (invert ? startX - ev.clientX : ev.clientX - startX));
    const up = () => { setDrag(false); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); document.body.style.cursor = ''; };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.style.cursor = 'col-resize';
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowLeft') onResize(width + (invert ? step : -step));
    if (e.key === 'ArrowRight') onResize(width + (invert ? -step : step));
  };
  return <div className={`splitter${drag ? ' dragging' : ''}`} role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} onPointerDown={onPointerDown} onKeyDown={onKey} />;
}
