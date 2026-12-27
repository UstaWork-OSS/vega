'use client';

import { ErrorState } from '@/components/ErrorState';
import { copy } from '@/lib/copy';
import './globals.css';

// When the layout itself fails, this replaces the whole document.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang={copy.lang}>
      <body>
        <main id="main" className="page">
          <ErrorState onRetry={reset} />
        </main>
      </body>
    </html>
  );
}
