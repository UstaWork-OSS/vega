import { copy } from '@/lib/copy';

export default function Loading() {
  return (
    <main id="main" className="page" aria-busy="true">
      <p className="loading" role="status">
        {copy.loading}
      </p>
    </main>
  );
}
