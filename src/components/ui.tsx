import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import type { InboxStatus } from "@/lib/services/requests";

/**
 * Shared building blocks. Plain functions and server-safe components only, so
 * both Server and Client Components can use them.
 */

export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "clay";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-moss-700 text-white shadow-sm hover:bg-moss-800 active:bg-moss-900 disabled:bg-moss-300",
  secondary: "bg-white text-stone-800 ring-1 ring-inset ring-stone-300 hover:bg-stone-50 active:bg-stone-100 disabled:text-stone-400",
  ghost: "text-stone-700 hover:bg-stone-900/5 active:bg-stone-900/10",
  danger: "bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50",
  clay: "bg-clay-500 text-white shadow-sm hover:bg-clay-600 active:bg-clay-700 disabled:bg-clay-200",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-sm gap-1.5 rounded-lg",
  md: "h-10 px-4 text-sm gap-2 rounded-xl",
  lg: "h-12 px-5 text-base gap-2 rounded-xl",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra?: string): string {
  return cx(
    "inline-flex items-center justify-center font-semibold whitespace-nowrap transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss-600 disabled:cursor-not-allowed",
    VARIANTS[variant],
    SIZES[size],
    extra,
  );
}

export function Button({ variant = "primary", size = "md", className, ...props }: ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return <button className={buttonClass(variant, size, className)} {...props} />;
}

export function LinkButton({ variant = "primary", size = "md", className, ...props }: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}

export const inputClass =
  "block w-full rounded-xl border-0 bg-white px-3.5 py-2.5 text-[15px] text-stone-900 shadow-sm ring-1 ring-inset ring-stone-300 " +
  "placeholder:text-stone-400 focus:ring-2 focus:ring-inset focus:ring-moss-600 focus:outline-none disabled:bg-stone-50 disabled:text-stone-500";

export function Field({ label, hint, error, htmlFor, children, className }: { label: string; hint?: ReactNode; error?: string; htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium text-stone-800">
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1.5 text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-[13px] text-stone-500">{hint}</p>
      ) : null}
    </div>
  );
}

export function Card({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div className={cx("rounded-2xl bg-white ring-1 ring-stone-200/80 shadow-[0_1px_2px_rgba(28,25,23,0.04)]", className)} {...props}>
      {children}
    </div>
  );
}

const STATUS_STYLES: Record<InboxStatus | "active" | "paused", string> = {
  new: "bg-clay-50 text-clay-700 ring-clay-200",
  replied: "bg-sky-50 text-sky-800 ring-sky-200",
  closed: "bg-stone-100 text-stone-600 ring-stone-200",
  active: "bg-moss-50 text-moss-700 ring-moss-200",
  paused: "bg-amber-50 text-amber-800 ring-amber-200",
};

const STATUS_LABELS: Record<InboxStatus | "active" | "paused", string> = {
  new: "New",
  replied: "Replied",
  closed: "Closed",
  active: "Active",
  paused: "Paused",
};

export function StatusBadge({ status }: { status: InboxStatus | "active" | "paused" }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", STATUS_STYLES[status])}>
      <span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow ? <div className="mb-1 text-sm font-medium text-moss-700">{eyebrow}</div> : null}
        <h1 className="text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-[15px] text-stone-600">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-12 text-center">
      <p className="text-base font-semibold text-stone-800">{title}</p>
      {children ? <div className="mx-auto mt-1.5 max-w-md text-sm text-stone-600">{children}</div> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Notice({ tone = "info", title, children, className }: { tone?: "info" | "warning" | "success" | "error"; title?: ReactNode; children?: ReactNode; className?: string }) {
  const tones = {
    info: "bg-sky-50 text-sky-900 ring-sky-200",
    warning: "bg-amber-50 text-amber-900 ring-amber-200",
    success: "bg-moss-50 text-moss-800 ring-moss-200",
    error: "bg-red-50 text-red-800 ring-red-200",
  } as const;
  return (
    <div className={cx("rounded-xl px-4 py-3 text-sm ring-1 ring-inset", tones[tone], className)} role={tone === "error" ? "alert" : "status"}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {children ? <div className={title ? "mt-0.5" : undefined}>{children}</div> : null}
    </div>
  );
}
