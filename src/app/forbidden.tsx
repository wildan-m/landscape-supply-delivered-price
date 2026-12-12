import Link from "next/link";
import { ShieldIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui";

/** Rendered with HTTP 403 by forbidden(), such as when a yard opens another yard's listing editor. */
export default function Forbidden() {
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center sm:py-24">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-red-50 text-red-700 ring-1 ring-red-100">
        <ShieldIcon className="size-7" />
      </span>
      <p className="mt-5 text-sm font-semibold text-red-700">403 · Not allowed</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-900">This belongs to someone else</h1>
      <p className="mt-2 text-[15px] text-stone-600">
        Yard accounts can only manage their own yard&apos;s listings, rates and inbox, and the yard dashboard is for yard accounts only. Nothing was changed.
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <Link href="/yard" className={buttonClass("primary")}>
          Go to my dashboard
        </Link>
        <Link href="/" className={buttonClass("secondary")}>
          Browse materials
        </Link>
      </div>
    </div>
  );
}
