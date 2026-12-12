"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "./ui";

export interface NavItem {
  href: string;
  label: string;
  badge?: number;
}

/** Header links with the current section highlighted. */
export function NavLinks({ items, className }: { items: NavItem[]; className?: string }) {
  const pathname = usePathname();
  const isActive = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/listings") : href === "/yard" ? pathname === "/yard" : pathname.startsWith(href));
  return (
    <nav className={cx("scrollbar-none flex items-center gap-1 overflow-x-auto", className)} aria-label="Main">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={isActive(item.href) ? "page" : undefined}
          className={cx(
            "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors",
            isActive(item.href) ? "bg-moss-50 text-moss-800" : "text-stone-600 hover:bg-stone-900/5 hover:text-stone-900",
          )}
        >
          {item.label}
          {item.badge ? <span className="rounded-full bg-clay-500 px-1.5 py-px text-[11px] font-bold leading-4 text-white">{item.badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
