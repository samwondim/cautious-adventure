import type { CSSProperties } from 'react';

export const metadata = { title: 'Origin | Coming soon', robots: { index: false } };

const page: CSSProperties = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 14,
  padding: 24,
  textAlign: 'center',
  background: '#000',
  color: '#fff',
  fontFamily: 'sans-serif',
};

const link: CSSProperties = {
  marginTop: 10,
  padding: '12px 22px',
  border: '1px solid #c5b395',
  borderRadius: 6,
  color: '#c5b395',
  textDecoration: 'none',
  fontWeight: 'bold',
};

/** Answers the legacy report, admin and backup URLs until phase 6 rebuilds those pages (see next.config.ts). */
export default function ComingSoon() {
  return (
    <main style={page}>
      <h1 style={{ margin: 0, color: '#c5b395', letterSpacing: 2 }}>COMING BACK SOON</h1>
      <p style={{ margin: 0, color: '#aaa', maxWidth: 420, lineHeight: 1.5 }}>
        This page is being rebuilt and returns in a later update. Orders and the kitchen screen work as usual.
      </p>
      <a href="/cashier.html" style={link}>
        Back to the cashier
      </a>
    </main>
  );
}
