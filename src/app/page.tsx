import Link from "next/link";
import { DeliveryAddressForm } from "@/components/address-picker";
import { SearchIcon, TruckIcon } from "@/components/icons";
import { ListingCard } from "@/components/listing-card";
import { EmptyState, cx } from "@/components/ui";
import { addressHint } from "@/lib/address-hint";
import { readDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { MATERIALS } from "@/lib/materials";
import { browseListings } from "@/lib/services/browse";
import { activeMaterialCounts } from "@/lib/services/yards";

function param(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

export default async function BrowsePage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const q = param(params.q).slice(0, 100);
  const material = param(params.material);
  const sortParam = param(params.sort) || undefined;
  const provider = getDistanceProvider();
  const address = await readDeliveryAddress();
  const [result, counts] = await Promise.all([browseListings({ q, material, sort: sortParam }, address, provider), activeMaterialCounts()]);

  /** Browse URL with one filter changed and the others kept. */
  const href = (change: Record<string, string | null>) => {
    const next = new URLSearchParams();
    const merged = { q, material, sort: sortParam ?? "", ...change };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const text = next.toString();
    return text ? `/?${text}` : "/";
  };
  const pricedCount = result.items.filter((item) => item.price.kind === "priced").length;

  return (
    <div>
      {address ? (
        <section className="border-b border-stone-200/70 bg-gradient-to-b from-moss-50 to-transparent">
          <div className="mx-auto max-w-7xl px-4 pb-6 pt-8 sm:px-6">
            <p className="flex items-center gap-2 text-sm font-medium text-moss-700">
              <TruckIcon className="size-4" /> Delivered prices
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">Landscape materials delivered to {address.label}</h1>
            <p className="mt-1.5 text-[15px] text-stone-600">
              Each price includes delivery from the yard for that listing&apos;s minimum order. Open a listing to change the quantity.{" "}
              <span className="whitespace-nowrap rounded-full bg-white px-2 py-0.5 text-xs font-medium text-stone-600 ring-1 ring-stone-200">Distance: {provider.sourceLabel}</span>
            </p>
          </div>
        </section>
      ) : (
        <section className="relative overflow-hidden border-b border-stone-200/70 bg-moss-800 text-white">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_20%,rgba(196,104,58,0.35),transparent_45%),radial-gradient(circle_at_10%_90%,rgba(156,185,141,0.25),transparent_40%)]" aria-hidden="true" />
          <div className="relative mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[1.1fr_1fr] lg:items-center">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wider text-moss-200">Bulk landscape supply</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-5xl">One price, delivered to your driveway.</h1>
              <p className="mt-3 max-w-xl text-base text-moss-100 sm:text-lg">
                Mulch, soil, gravel and stone from local yards. Enter where it goes and every price includes the delivery fee for your distance and load size.
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 text-stone-900 shadow-2xl sm:p-5">
              <p className="text-[15px] font-semibold">Where should it be delivered?</p>
              <div className="mt-3">
                <DeliveryAddressForm large hint={addressHint(provider)} />
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <form action="/" className="relative w-full lg:max-w-md" role="search">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-stone-400" />
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search mulch, pea gravel, flagstone, yard name"
              className="h-11 w-full rounded-xl border-0 bg-white pl-10 pr-4 text-[15px] shadow-sm ring-1 ring-stone-300 ring-inset placeholder:text-stone-400 focus:ring-2 focus:ring-moss-600 focus:outline-none"
            />
            {material ? <input type="hidden" name="material" value={material} /> : null}
            {sortParam ? <input type="hidden" name="sort" value={sortParam} /> : null}
          </form>

          <div className="flex items-center gap-2 text-sm">
            <span className="text-stone-500">Sort</span>
            <div className="inline-flex rounded-xl bg-stone-200/60 p-1">
              <Link
                href={href({ sort: "price" })}
                aria-current={result.sort === "price" ? "true" : undefined}
                className={cx("rounded-lg px-3 py-1.5 font-medium", result.sort === "price" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900")}
              >
                Lowest delivered price
              </Link>
              <Link
                href={href({ sort: "match" })}
                aria-current={result.sort === "match" ? "true" : undefined}
                className={cx("rounded-lg px-3 py-1.5 font-medium", result.sort === "match" ? "bg-white text-stone-900 shadow-sm" : "text-stone-600 hover:text-stone-900")}
              >
                {q ? "Best match" : "Newest"}
              </Link>
            </div>
          </div>
        </div>

        <div className="scrollbar-none -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
          <Link
            href={href({ material: null })}
            className={cx(
              "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ring-inset",
              !material ? "bg-moss-700 text-white ring-moss-700" : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50",
            )}
          >
            All materials
          </Link>
          {MATERIALS.filter((entry) => counts.has(entry.slug)).map((entry) => (
            <Link
              key={entry.slug}
              href={href({ material: entry.slug })}
              className={cx(
                "shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ring-1 ring-inset",
                material === entry.slug ? "bg-moss-700 text-white ring-moss-700" : "bg-white text-stone-700 ring-stone-300 hover:bg-stone-50",
              )}
            >
              {entry.name} <span className={material === entry.slug ? "text-moss-200" : "text-stone-400"}>{counts.get(entry.slug)}</span>
            </Link>
          ))}
        </div>

        {result.needsAddressToSort ? (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200 ring-inset">Set a delivery address to sort by delivered price.</p>
        ) : null}

        <p className="mt-5 text-sm text-stone-500">
          {result.items.length} {result.items.length === 1 ? "listing" : "listings"}
          {q ? ` for "${q}"` : ""}
          {address ? ` · ${pricedCount} deliver to this address` : ""}
        </p>

        {result.items.length > 0 ? (
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {result.items.map((item, index) => (
              <ListingCard key={item.listing.id} listing={item.listing} price={item.price} priority={index < 3} />
            ))}
          </div>
        ) : (
          <div className="mt-3">
            <EmptyState title="Nothing matches that search" action={<Link href="/" className="font-semibold text-moss-700 underline-offset-2 hover:underline">Clear filters</Link>}>
              Try a broader word like &ldquo;mulch&rdquo; or &ldquo;gravel&rdquo;, or another material type.
            </EmptyState>
          </div>
        )}
      </div>
    </div>
  );
}
