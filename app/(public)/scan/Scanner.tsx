'use client';

import { useEffect, useRef, useState } from 'react';
import { tableLinkTarget } from '@/lib/scan-link';

type Phase = 'starting' | 'scanning' | 'denied' | 'found';

/**
 * Reads the table QR with the camera (html5-qrcode, loaded only here). It only ever opens a link on this site's own
 * host with the `/t` path; any other code is refused with a message.
 */
export function Scanner() {
  const [phase, setPhase] = useState<Phase>('starting');
  const [refused, setRefused] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let scanner: import('html5-qrcode').Html5Qrcode | null = null;
    let cancelled = false;

    (async () => {
      const { Html5Qrcode } = await import('html5-qrcode');
      if (cancelled) return;
      scanner = new Html5Qrcode('reader');
      try {
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 }, aspectRatio: 1 },
          (text) => {
            const target = tableLinkTarget(text, window.location.origin);
            if (target === null) {
              setRefused(true);
              return;
            }
            setPhase('found');
            if (navigator.vibrate) navigator.vibrate(100);
            const go = () => window.location.assign(target);
            scanner?.stop().then(go, go);
          },
          () => {},
        );
        if (!cancelled) setPhase('scanning');
      } catch {
        if (!cancelled) setPhase('denied');
      }
    })();

    return () => {
      cancelled = true;
      if (scanner?.isScanning) scanner.stop().catch(() => {});
    };
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <div id="reader" className="w-full max-w-[320px] overflow-hidden rounded-card border border-line bg-card" aria-label="Camera view" />
      <p role="status" aria-live="polite" className="min-h-5 text-center text-[13px] text-muted">
        {phase === 'starting' && 'Starting the camera...'}
        {phase === 'scanning' && !refused && 'Point the camera at the QR code on your table.'}
        {phase === 'found' && 'Found it. Opening the menu...'}
      </p>
      {refused && phase === 'scanning' && (
        <p role="alert" className="max-w-sm text-center text-[13px] text-err">
          That is not a table QR code for this restaurant. Scan the one on your table.
        </p>
      )}
      {phase === 'denied' && (
        <p role="alert" className="max-w-sm text-center text-[13px] text-err">
          The camera could not start. Allow camera access for this page in your browser settings and reload, or ask a waiter for the table link.
        </p>
      )}
    </div>
  );
}
