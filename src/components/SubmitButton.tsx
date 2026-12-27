import type { ReactNode } from 'react';

/**
 * A form's submit button. The starter's forms are plain HTML forms that work
 * without JavaScript; a form that later uses a React action can show its
 * pending state with useFormStatus in a client component of its own.
 */
export function SubmitButton({ children }: { children: ReactNode }) {
  return (
    <button type="submit" className="button">
      {children}
    </button>
  );
}
