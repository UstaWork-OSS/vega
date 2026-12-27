'use client';

import { useEffect } from 'react';
import { ErrorState } from '@/components/ErrorState';

// A page that failed shows this inside the layout. The error stays in the
// server's log; the person reads only the copy.
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('page error', error.digest ?? '');
  }, [error]);
  return (
    <main id="main" className="page">
      <ErrorState onRetry={reset} />
    </main>
  );
}
