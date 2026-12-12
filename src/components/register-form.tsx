"use client";

import { useActionState } from "react";
import { register } from "@/app/actions/auth";
import type { FormState } from "@/lib/form-state";
import { Button, Field, cx, inputClass } from "./ui";

export function RegisterForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(register, undefined);
  const fieldError = (name: string) => state?.fields?.[name];
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Name" htmlFor="displayName" error={fieldError("displayName")}>
        <input id="displayName" name="displayName" autoComplete="name" required defaultValue={state?.values?.displayName} className={cx(inputClass, fieldError("displayName") && "ring-red-400")} />
      </Field>
      <Field label="Email" htmlFor="email" error={fieldError("email")}>
        <input id="email" name="email" type="email" autoComplete="email" required defaultValue={state?.values?.email} className={cx(inputClass, fieldError("email") && "ring-red-400")} />
      </Field>
      <Field label="Phone" htmlFor="phone" hint="Optional. Yards use it to confirm delivery times." error={fieldError("phone")}>
        <input id="phone" name="phone" type="tel" autoComplete="tel" defaultValue={state?.values?.phone} className={inputClass} />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 10 characters." error={fieldError("password")}>
        <input id="password" name="password" type="password" autoComplete="new-password" required minLength={10} className={cx(inputClass, fieldError("password") && "ring-red-400")} />
      </Field>
      {state?.error && !state.fields ? (
        <p className="text-sm text-red-700" role="alert">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending ? "Creating account..." : "Create account"}
      </Button>
    </form>
  );
}
