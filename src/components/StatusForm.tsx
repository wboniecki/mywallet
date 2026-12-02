"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";

/** Formularz z komunikatem o wyniku akcji serwera. */
export default function StatusForm({
  action,
  children,
  className,
  submit,
  primary = true,
}: {
  action: (s: FormState, fd: FormData) => Promise<FormState>;
  children?: React.ReactNode;
  className?: string;
  submit: string;
  primary?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="actions span-all">
        <button className={primary ? "primary" : ""} disabled={pending}>
          {pending ? "Chwileczkę…" : submit}
        </button>
        {state.ok && <span className="note ok">{state.ok}</span>}
        {state.error && <span className="note err">{state.error}</span>}
      </div>
    </form>
  );
}
