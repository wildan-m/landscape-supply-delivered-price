import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { RegisterForm } from "@/components/register-form";
import { Card } from "@/components/ui";
import { getViewer, safeNextPath } from "@/lib/auth/viewer";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({ searchParams }: PageProps<"/register">) {
  const next = safeNextPath((await searchParams).next, "/");
  if (await getViewer()) redirect(next);
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">Create a buyer account</h1>
      <p className="mt-1 text-[15px] text-stone-600">Request deliveries and message yards. Yard accounts are set up by the marketplace team.</p>
      <Card className="mt-6 p-5 sm:p-6">
        <RegisterForm next={next} />
      </Card>
      <p className="mt-4 text-center text-sm text-stone-600">
        Already have an account?{" "}
        <Link href="/login" className="font-semibold text-moss-700 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
