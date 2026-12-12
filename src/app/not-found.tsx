import Link from "next/link";
import { buttonClass } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center sm:py-24">
      <p className="text-sm font-semibold text-moss-700">404</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-900">That page is not here</h1>
      <p className="mt-2 text-[15px] text-stone-600">The listing may have been paused or removed by its yard.</p>
      <Link href="/" className={buttonClass("primary", "md", "mt-6")}>
        Browse materials
      </Link>
    </div>
  );
}
