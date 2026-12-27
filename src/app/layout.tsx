import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { copy } from '@/lib/copy';
import './globals.css';

// The typefaces of the approved design, Turkish letters included. They are
// linked here because the build drops an external @import from the stylesheet.
const FONT_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Anton&family=DM+Sans:opsz,wght@9..40,400..700&family=Space+Mono:wght@400;700&display=swap';

export const metadata: Metadata = {
  title: { default: copy.product.name, template: `%s · ${copy.product.name}` },
  description: copy.product.purpose,
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={copy.lang}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FONT_STYLESHEET} />
      </head>
      <body>
        <a className="skip-link" href="#main">
          {copy.nav.skip}
        </a>
        {children}
      </body>
    </html>
  );
}
