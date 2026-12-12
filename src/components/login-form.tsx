"use client";

import { useActionState, useRef } from "react";
import { signIn } from "@/app/actions/auth";
import type { FormState } from "@/lib/form-state";
import { Button, Field, inputClass } from "./ui";

export interface TestAccount {
  email: string;
  name: string;
  detail: string;
}

/** Sign-in form. In local runs it also lists the seeded test accounts with a one-click fill. */
export function LoginForm({ next, testAccounts, testPassword }: { next: string; testAccounts: TestAccount[] | null; testPassword: string | null }) {
  const [state, action, pending] = useActionState<FormState, FormData>(signIn, undefined);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);

  function fill(account: TestAccount) {
    if (email.current) email.current.value = account.email;
    if (password.current && testPassword) password.current.value = testPassword;
    password.current?.form?.requestSubmit();
  }

  return (
    <div className="space-y-6">
      <form action={action} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Email" htmlFor="email">
          <input ref={email} id="email" name="email" type="email" autoComplete="email" required defaultValue={state?.values?.email} className={inputClass} />
        </Field>
        <Field label="Password" htmlFor="password">
          <input ref={password} id="password" name="password" type="password" autoComplete="current-password" required className={inputClass} />
        </Field>
        {state?.error ? (
          <p className="text-sm text-red-700" role="alert">
            {state.error}
          </p>
        ) : null}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? "Signing in..." : "Sign in"}
        </Button>
      </form>

      {testAccounts ? (
        <div className="rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200 ring-inset">
          <p className="text-sm font-semibold text-stone-800">Test accounts</p>
          <p className="mt-0.5 text-xs text-stone-500">
            Seeded for local runs. Shared password: <code className="whitespace-nowrap rounded bg-white px-1 py-0.5 ring-1 ring-stone-200">{testPassword}</code>
          </p>
          <ul className="mt-3 divide-y divide-stone-200">
            {testAccounts.map((account) => (
              <li key={account.email} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 text-sm">
                  <span className="block truncate font-medium text-stone-800">{account.name}</span>
                  <span className="block truncate text-xs text-stone-500">
                    {account.email} · {account.detail}
                  </span>
                </span>
                <Button type="button" variant="secondary" size="sm" onClick={() => fill(account)} disabled={pending}>
                  Sign in
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
