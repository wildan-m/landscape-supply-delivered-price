"use server";

import { redirect } from "next/navigation";
import { authenticate, registerBuyer } from "@/lib/auth/accounts";
import { endSession, requestIp, safeNextPath, startSession } from "@/lib/auth/viewer";
import { type FormState, formText, toFormState } from "@/lib/form-state";

export async function signIn(_previous: FormState, formData: FormData): Promise<FormState> {
  const email = formText(formData, "email") ?? "";
  const next = safeNextPath(formData.get("next"), "");
  let role: "buyer" | "yard_manager";
  try {
    const result = await authenticate({ email, password: formData.get("password") ?? "" }, await requestIp());
    // A fresh session id on every sign-in, so a session id planted before sign-in is useless.
    await startSession(result.userId);
    role = result.role;
  } catch (error) {
    return toFormState(error, { email });
  }
  redirect(next || (role === "yard_manager" ? "/yard" : "/"));
}

export async function register(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = {
    displayName: formText(formData, "displayName") ?? "",
    email: formText(formData, "email") ?? "",
    phone: formText(formData, "phone") ?? "",
  };
  try {
    const { userId } = await registerBuyer({ ...values, password: formData.get("password") ?? "" });
    await startSession(userId);
  } catch (error) {
    return toFormState(error, values);
  }
  redirect(safeNextPath(formData.get("next"), "/"));
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/");
}
