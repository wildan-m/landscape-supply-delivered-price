import { isAppError } from "@/lib/errors";

/**
 * What a Server Action hands back to its form through useActionState: a
 * message, per-field errors and the values to refill, or a success flag.
 */
export type FormState =
  | {
      ok?: boolean;
      message?: string;
      error?: string;
      fields?: Record<string, string>;
      values?: Record<string, string>;
    }
  | undefined;

/** Turns an expected service error into form state; anything unexpected is rethrown to the error page. */
export function toFormState(error: unknown, values?: Record<string, string>): FormState {
  if (isAppError(error)) return { error: error.message, fields: error.fields, values };
  throw error;
}

/** Reads a text field; empty strings become undefined so validation reports them as missing. */
export function formText(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Reads a numeric field; blank or non-numeric input becomes undefined. */
export function formNumber(formData: FormData, name: string): number | undefined {
  const text = formText(formData, name);
  if (text === undefined) return undefined;
  const value = Number(text.replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
}
