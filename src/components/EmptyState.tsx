import type { ReactNode } from 'react';

type Props = {
  title: string;
  body?: string;
  action?: ReactNode;
};

/** What a list or a screen shows while it has nothing yet. */
export function EmptyState({ title, body, action }: Props) {
  return (
    <section className="state" aria-labelledby="empty-state-title">
      <h2 id="empty-state-title" className="state__title">
        {title}
      </h2>
      {body ? <p className="state__body">{body}</p> : null}
      {action ? <div className="state__actions">{action}</div> : null}
    </section>
  );
}
