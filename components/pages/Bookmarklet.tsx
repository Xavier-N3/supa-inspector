'use client';
import { useEffect, useRef } from 'react';
import { toast } from '@/lib/client/store';

export function bookmarkletCode(agentUrl: string) {
  const msg = "Supa Inspector could not load. This page's Content-Security-Policy probably blocks external scripts. Use the Chrome extension instead.";
  return `javascript:(function(){var s=document.createElement('script');s.src=${JSON.stringify(agentUrl)}+'&_='+Date.now();s.onerror=function(){alert(${JSON.stringify(msg)})};(document.head||document.documentElement).appendChild(s);})();`;
}

export function BookmarkletLink({ agentUrl, label = 'Supa Inspector' }: { agentUrl: string; label?: string }) {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => { ref.current?.setAttribute('href', bookmarkletCode(agentUrl)); }, [agentUrl]);
  return (
    <a ref={ref} className="bookmarklet" draggable onClick={(e) => { e.preventDefault(); toast('Drag the button to your bookmarks bar, then click it on the page you want to inspect.'); }}>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><path d="M9 1 3 9h4.5L7 15l6-8H8.5z" fill="currentColor" /></svg>{label}
    </a>
  );
}
