'use client';

import { Camera, Check, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { CAMERA_CONSTRAINTS, CAMERA_DENIED, CAMERA_HINT, CAMERA_UNSUPPORTED, PHOTO_JPEG_QUALITY, scaledSize } from '@/lib/screens/receipt-photo';
import { notify } from '@/components/origin/notify';
import { ScreenDialog } from '../ScreenDialog';

const cameraSupported = (): boolean => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

/**
 * The live camera for a receipt photo (PORT_PLAN.md 20.4 C43). As on the legacy page the photo must be taken now: there
 * is no gallery or file option. The stream stops when the dialog closes.
 */
export function ReceiptCamera({ method, onUse, onClose }: { method: string; onUse: (blob: Blob) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const [supported] = useState(cameraSupported);
  const [error, setError] = useState<string | null>(supported ? null : CAMERA_UNSUPPORTED);
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);

  const start = useCallback(() => {
    if (!cameraSupported()) return;
    navigator.mediaDevices
      .getUserMedia(CAMERA_CONSTRAINTS)
      .then(async (s) => {
        if (!alive.current) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => undefined);
        }
      })
      .catch(() => setError(CAMERA_DENIED));
  }, []);

  useEffect(() => {
    alive.current = true;
    if (supported) start();
    return () => {
      alive.current = false;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [start, supported]);

  const shotUrl = shot?.url;
  useEffect(() => () => {
    if (shotUrl) URL.revokeObjectURL(shotUrl);
  }, [shotUrl]);

  function snap() {
    const v = video.current;
    if (!stream.current || !v || !v.videoWidth) {
      setError(null);
      return start();
    }
    const { width, height } = scaledSize(v.videoWidth, v.videoHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(v, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return notify.error('Could not take the photo. Try again.');
        setShot({ blob, url: URL.createObjectURL(blob) });
      },
      'image/jpeg',
      PHOTO_JPEG_QUALITY,
    );
  }

  return (
    <ScreenDialog open onOpenChange={(open) => !open && onClose()} title={`Photograph ${method} receipt`} description={CAMERA_HINT}>
      <div className="relative aspect-[3/4] overflow-hidden rounded-control border border-line bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL, not a site image */}
        {shot && <img src={shot.url} alt="The photo you just took" className="size-full object-contain" />}
        <video ref={video} autoPlay playsInline muted className={shot ? 'hidden' : 'size-full object-cover'} aria-label="Camera view" />
        {!shot && <div aria-hidden className="pointer-events-none absolute inset-[8%] rounded-control border-2 border-dashed border-white/70" />}
      </div>
      {error && (
        <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
          {error}
        </p>
      )}
      {shot ? (
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className="min-h-12" onClick={() => setShot(null)}>
            <RotateCcw aria-hidden />
            Retake
          </Button>
          <Button type="button" className="min-h-12" onClick={() => onUse(shot.blob)}>
            <Check aria-hidden />
            Use this photo
          </Button>
        </div>
      ) : (
        <Button type="button" className="min-h-12 w-full" disabled={!supported} onClick={snap}>
          <Camera aria-hidden />
          Take photo
        </Button>
      )}
    </ScreenDialog>
  );
}
