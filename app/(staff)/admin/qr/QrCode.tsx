import qrcode from 'qrcode-generator';

/**
 * A QR code drawn as one SVG path (error correction M). It is always black on white, whatever the theme, because a
 * scanner needs dark modules on a light ground. The white quiet zone around it is part of the image.
 */
export function QrCode({ value, label }: { value: string; label: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let d = '';
  for (let row = 0; row < n; row++) {
    let col = 0;
    while (col < n) {
      if (!qr.isDark(row, col)) {
        col++;
        continue;
      }
      const start = col;
      while (col < n && qr.isDark(row, col)) col++;
      d += `M${start + quiet} ${row + quiet}h${col - start}v1h-${col - start}z`;
    }
  }
  const size = n + quiet * 2;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="h-auto w-full bg-white text-black" shapeRendering="crispEdges">
      <path d={d} fill="currentColor" />
    </svg>
  );
}
