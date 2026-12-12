/**
 * Material types a listing can belong to. The slugs mirror the check
 * constraint on listings.material_type.
 *
 * The densities are typical loose (as-dumped) weights in US tons per cubic
 * yard. They prefill the listing form so a yard only edits them when its own
 * product differs (wet sand, a heavier rock mix), and they let a ton-priced
 * listing work out how much truck box it fills.
 */
export const MATERIALS = [
  { slug: "mulch", name: "Mulch", tonsPerCubicYard: 0.45 },
  { slug: "soil", name: "Soil", tonsPerCubicYard: 1.1 },
  { slug: "compost", name: "Compost", tonsPerCubicYard: 0.6 },
  { slug: "gravel", name: "Gravel & base", tonsPerCubicYard: 1.4 },
  { slug: "sand", name: "Sand", tonsPerCubicYard: 1.35 },
  { slug: "decomposed-granite", name: "Decomposed granite", tonsPerCubicYard: 1.3 },
  { slug: "river-rock", name: "River rock", tonsPerCubicYard: 1.35 },
  { slug: "boulders", name: "Boulders", tonsPerCubicYard: 1.6 },
  { slug: "flagstone", name: "Flagstone", tonsPerCubicYard: 1.4 },
] as const;

export type MaterialSlug = (typeof MATERIALS)[number]["slug"];

export const MATERIAL_SLUGS = MATERIALS.map((material) => material.slug) as [MaterialSlug, ...MaterialSlug[]];

export function materialName(slug: string): string {
  return MATERIALS.find((material) => material.slug === slug)?.name ?? slug;
}

export function isMaterialSlug(value: string): value is MaterialSlug {
  return MATERIALS.some((material) => material.slug === value);
}
