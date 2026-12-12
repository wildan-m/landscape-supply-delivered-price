import { z } from "zod";
import type { Viewer } from "@/lib/auth/sessions";
import { query, queryOne, withTransaction } from "@/lib/db/pool";
import { invalid, notFoundError } from "@/lib/errors";
import type { PricingMode, RateCard, TruckClass } from "@/lib/pricing/engine";
import { requireYardManager } from "./guards";

export const MAX_TRUCK_CLASSES = 6;

export interface YardRates extends RateCard {
  yardId: string;
  yardName: string;
  ratesUpdatedAt: Date;
}

export async function getYardRates(yardId: string): Promise<YardRates> {
  const yard = await queryOne<{
    id: string;
    name: string;
    pricing_mode: PricingMode;
    per_mile_cents: number | null;
    minimum_fee_cents: number | null;
    max_radius_miles: number;
    rates_updated_at: Date;
  }>("select id, name, pricing_mode, per_mile_cents, minimum_fee_cents, max_radius_miles, rates_updated_at from yards where id = $1", [yardId]);
  if (!yard) throw notFoundError("Yard not found.");
  const trucks = await query<{ id: string; name: string; capacity_cubic_yards: number; payload_tons: number; flat_fee_cents: number | null }>(
    "select id, name, capacity_cubic_yards, payload_tons, flat_fee_cents from truck_classes where yard_id = $1 order by sort_order, capacity_cubic_yards",
    [yardId],
  );
  return {
    yardId: yard.id,
    yardName: yard.name,
    ratesUpdatedAt: yard.rates_updated_at,
    mode: yard.pricing_mode,
    perMileCents: yard.per_mile_cents,
    minimumFeeCents: yard.minimum_fee_cents,
    maxRadiusMiles: yard.max_radius_miles,
    trucks: trucks.map(
      (t): TruckClass => ({
        id: t.id,
        name: t.name,
        capacityCubicYards: t.capacity_cubic_yards,
        payloadTons: t.payload_tons,
        flatFeeCents: t.flat_fee_cents,
      }),
    ),
  };
}

const truckSchema = z.object({
  name: z.string().trim().min(1, { error: "Name each truck class." }).max(60),
  capacityCubicYards: z.coerce.number({ error: "Enter the box size." }).positive({ error: "Box size must be above zero." }).max(60),
  payloadTons: z.coerce.number({ error: "Enter the payload." }).positive({ error: "Payload must be above zero." }).max(60),
  flatFeeCents: z.coerce.number().int().min(0).max(1_000_000).nullable().optional().transform((value) => value ?? null),
});

export const ratesInputSchema = z
  .object({
    mode: z.enum(["truck_class", "per_mile"], { error: "Choose how delivery is priced." }),
    perMileCents: z.coerce.number().int().positive({ error: "Enter a rate per mile." }).max(100_000).nullable().optional(),
    minimumFeeCents: z.coerce.number().int().min(0).max(1_000_000).nullable().optional(),
    maxRadiusMiles: z.coerce.number({ error: "Enter a delivery radius." }).positive({ error: "Radius must be above zero." }).max(300),
    trucks: z
      .array(truckSchema)
      .min(1, { error: "Add at least one truck class." })
      .max(MAX_TRUCK_CLASSES, { error: `Up to ${MAX_TRUCK_CLASSES} truck classes.` }),
  })
  .superRefine((value, ctx) => {
    if (value.mode === "truck_class") {
      value.trucks.forEach((truck, index) => {
        if (truck.flatFeeCents === null) ctx.addIssue({ code: "custom", path: ["trucks", index, "flatFeeCents"], message: "Enter a fee per trip." });
      });
    } else {
      if (value.perMileCents == null) ctx.addIssue({ code: "custom", path: ["perMileCents"], message: "Enter a rate per mile." });
      if (value.minimumFeeCents == null) ctx.addIssue({ code: "custom", path: ["minimumFeeCents"], message: "Enter a minimum fee per trip." });
    }
    const names = value.trucks.map((truck) => truck.name.toLowerCase());
    if (new Set(names).size !== names.length) ctx.addIssue({ code: "custom", path: ["trucks"], message: "Give each truck class a different name." });
  });

/**
 * Replaces a yard's rates in one transaction. Quotes read rates live, so the
 * next page view prices with the new rates; requests already sent keep the
 * quote they were sent with.
 */
export async function updateYardRates(viewer: Viewer | null, input: unknown): Promise<YardRates> {
  const manager = requireYardManager(viewer);
  const parsed = ratesInputSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
    throw invalid("Check the highlighted fields.", fields);
  }
  const value = parsed.data;
  await withTransaction(async (db) => {
    await query(
      `update yards
          set pricing_mode = $2, per_mile_cents = $3, minimum_fee_cents = $4, max_radius_miles = $5, rates_updated_at = now()
        where id = $1`,
      [
        manager.yardId,
        value.mode,
        // Per-mile figures are kept even in truck-class mode, so switching back restores them.
        value.perMileCents ?? null,
        value.minimumFeeCents ?? null,
        value.maxRadiusMiles,
      ],
      db,
    );
    await query("delete from truck_classes where yard_id = $1", [manager.yardId], db);
    for (const [index, truck] of value.trucks.entries()) {
      await query(
        `insert into truck_classes (yard_id, name, capacity_cubic_yards, payload_tons, flat_fee_cents, sort_order)
         values ($1, $2, $3, $4, $5, $6)`,
        [manager.yardId, truck.name, truck.capacityCubicYards, truck.payloadTons, truck.flatFeeCents, index],
        db,
      );
    }
  });
  return getYardRates(manager.yardId);
}
