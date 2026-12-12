import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { type TestAccount, LoginForm } from "@/components/login-form";
import { Card } from "@/components/ui";
import { getViewer, safeNextPath } from "@/lib/auth/viewer";
import { query } from "@/lib/db/pool";
import { showTestAccounts } from "@/lib/env";
import { TEST_ACCOUNT_PASSWORD } from "@/lib/test-accounts";

export const metadata: Metadata = { title: "Sign in" };

/** Seeded accounts, listed only when SHOW_TEST_ACCOUNTS=1 (set by npm run dev:local). */
async function testAccounts(): Promise<TestAccount[] | null> {
  if (!showTestAccounts()) return null;
  const rows = await query<{ email: string; display_name: string; role: string; yard_name: string | null }>(
    `select u.email, u.display_name, u.role, y.name as yard_name
       from users u left join yard_managers m on m.user_id = u.id left join yards y on y.id = m.yard_id
      where u.email like '%@groundload.test'
      order by u.role, u.email`,
  );
  return rows.map((row) => ({ email: row.email, name: row.display_name, detail: row.yard_name ?? "Buyer" }));
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const next = safeNextPath((await searchParams).next, "");
  if (await getViewer()) redirect(next || "/");
  const accounts = await testAccounts();
  return (
    <div className="mx-auto max-w-md px-4 py-10 sm:py-16">
      <h1 className="text-2xl font-bold tracking-tight text-stone-900">Sign in</h1>
      <p className="mt-1 text-[15px] text-stone-600">
        Buyers send delivery requests; yard managers run their listings, rates and inbox.
      </p>
      <Card className="mt-6 p-5 sm:p-6">
        <LoginForm next={next} testAccounts={accounts} testPassword={accounts ? TEST_ACCOUNT_PASSWORD : null} />
      </Card>
      <p className="mt-4 text-center text-sm text-stone-600">
        New here?{" "}
        <Link href={next ? `/register?next=${encodeURIComponent(next)}` : "/register"} className="font-semibold text-moss-700 hover:underline">
          Create a buyer account
        </Link>
      </p>
    </div>
  );
}
