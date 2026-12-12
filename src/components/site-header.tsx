import Link from "next/link";
import { signOut } from "@/app/actions/auth";
import { addressHint } from "@/lib/address-hint";
import { getViewer } from "@/lib/auth/viewer";
import { queryOne } from "@/lib/db/pool";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { AddressPicker } from "./address-picker";
import { BrandMark, UserIcon } from "./icons";
import { type NavItem, NavLinks } from "./nav-links";
import { buttonClass } from "./ui";

async function newInboxCount(yardId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    `select (select count(*) from delivery_requests where yard_id = $1 and status = 'new')
          + (select count(*) from inquiries where yard_id = $1 and status = 'new') as count`,
    [yardId],
  );
  return row?.count ?? 0;
}

export async function SiteHeader() {
  const [viewer, address] = await Promise.all([getViewer(), readDeliveryAddress()]);
  const provider = getDistanceProvider();
  const items: NavItem[] = [{ href: "/", label: "Browse" }];
  if (viewer?.role === "buyer") items.push({ href: "/requests", label: "My requests" });
  if (viewer?.role === "yard_manager" && viewer.yardId) {
    items.push(
      { href: "/yard", label: "Dashboard" },
      { href: "/yard/listings", label: "Listings" },
      { href: "/yard/rates", label: "Rates" },
      { href: "/yard/inbox", label: "Inbox", badge: await newInboxCount(viewer.yardId) },
    );
  }

  const picker = <AddressPicker current={address ? { label: address.label } : null} sourceLabel={provider.sourceLabel} hint={addressHint(provider)} />;

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-white/90 backdrop-blur supports-[backdrop-filter]:bg-white/75">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="flex h-16 items-center gap-3">
          <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Groundload home">
            <BrandMark className="size-9" />
            <span className="text-lg font-bold tracking-tight text-stone-900">Groundload</span>
          </Link>
          <div className="hidden min-w-0 md:ml-3 md:block">{picker}</div>
          <NavLinks items={items} className="ml-auto hidden lg:flex" />
          <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-2">
            {viewer ? (
              <>
                <span className="hidden items-center gap-2 text-sm text-stone-600 sm:flex">
                  <span className="grid size-8 place-items-center rounded-full bg-moss-100 text-moss-700">
                    <UserIcon className="size-4" />
                  </span>
                  <span className="max-w-[180px] leading-tight">
                    <span className="block truncate font-medium text-stone-900">{viewer.displayName}</span>
                    <span className="block truncate text-xs text-stone-500">{viewer.role === "yard_manager" ? viewer.yardName : "Buyer"}</span>
                  </span>
                </span>
                <form action={signOut}>
                  <button type="submit" className={buttonClass("ghost", "sm")}>
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <>
                <Link href="/login" className={buttonClass("ghost", "sm")}>
                  Sign in
                </Link>
                <Link href="/register" className={buttonClass("primary", "sm", "hidden sm:inline-flex")}>
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
        <div className="pb-3 md:hidden">{picker}</div>
        {items.length > 1 ? <NavLinks items={items} className="-mx-1 pb-2 lg:hidden" /> : null}
      </div>
    </header>
  );
}
