import Link from 'next/link';
import { copy } from '@/lib/copy';

type Props = {
  title?: string;
  body?: string;
  /** Offered as a "try again" button when given. */
  onRetry?: () => void;
};

/** What a screen shows when it could not be shown. */
export function ErrorState({ title = copy.error.title, body = copy.error.body, onRetry }: Props) {
  return (
    <section className="state" role="alert" aria-labelledby="error-state-title">
      <h1 id="error-state-title" className="state__title">
        {title}
      </h1>
      <p className="state__body">{body}</p>
      <div className="state__actions">
        {onRetry ? (
          <button type="button" className="button" onClick={onRetry}>
            {copy.error.retry}
          </button>
        ) : null}
        <Link className="button button--quiet" href="/">
          {copy.error.home}
        </Link>
      </div>
    </section>
  );
}
