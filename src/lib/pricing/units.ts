/**
 * Units a yard can sell in, and the quantity rules that go with them.
 *
 * Bulk material (cubic yards, tons) is loaded with a skid steer bucket, so
 * half units are a real thing buyers order. Items sold "each" (a boulder, a
 * bag) cannot be split, so they move in whole numbers.
 */

export const UNITS = ["cubic_yard", "ton", "each"] as const;
export type Unit = (typeof UNITS)[number];

export const UNIT_LABELS: Record<Unit, { short: string; singular: string; plural: string }> = {
  cubic_yard: { short: "yd³", singular: "cubic yard", plural: "cubic yards" },
  ton: { short: "t", singular: "ton", plural: "tons" },
  each: { short: "ea", singular: "item", plural: "items" },
};

/** Smallest quantity increment a buyer can order in this unit. */
export function quantityStep(unit: Unit): number {
  return unit === "each" ? 1 : 0.5;
}

/** Tolerance for comparing quantities that went through floating point division. */
export const QUANTITY_EPSILON = 1e-9;

/** True when `quantity` is a whole multiple of the unit's step (0.5 yd³, 1 item...). */
export function isOnStep(quantity: number, unit: Unit): boolean {
  const steps = quantity / quantityStep(unit);
  return Math.abs(steps - Math.round(steps)) < QUANTITY_EPSILON;
}

/** Rounds down to the unit's step, e.g. 10.71 yd³ becomes 10.5 yd³. */
export function floorToStep(value: number, unit: Unit): number {
  const step = quantityStep(unit);
  return Math.floor(value / step + QUANTITY_EPSILON) * step;
}

/** Rounds to the nearest step, used to clean up subtraction noise (21 - 10.5 * 2). */
export function roundToStep(value: number, unit: Unit): number {
  const step = quantityStep(unit);
  return Math.round(value / step) * step;
}

/** Clamps a requested quantity into the listing's range and snaps it to the step. */
export function normalizeQuantity(value: number, unit: Unit, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const snapped = roundToStep(value, unit);
  return Math.min(max, Math.max(min, snapped));
}

/** "1 cubic yard", "2.5 cubic yards", "12 items". */
export function formatQuantity(quantity: number, unit: Unit, style: "short" | "long" = "short"): string {
  const number = Number.isInteger(quantity) ? String(quantity) : quantity.toFixed(1);
  const labels = UNIT_LABELS[unit];
  if (style === "short") return unit === "each" ? `${number} ${quantity === 1 ? "item" : "items"}` : `${number} ${labels.short}`;
  return `${number} ${quantity === 1 ? labels.singular : labels.plural}`;
}
