import Link from 'next/link';
import { copy } from '@/lib/copy';

export default function NotFound() {
  return (
    <main id="main" className="page">
      <section className="state" aria-labelledby="not-found-title">
        <h1 id="not-found-title" className="state__title">
          {copy.notFound.title}
        </h1>
        <p className="state__body">{copy.notFound.body}</p>
        <div className="state__actions">
          <Link className="button" href="/">
            {copy.notFound.action}
          </Link>
        </div>
      </section>
    </main>
  );
}
