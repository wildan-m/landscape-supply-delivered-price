import { clearDeliveryAddress, readDeliveryAddress, writeDeliveryAddress } from "@/lib/delivery-address-cookie";
import { getDistanceProvider } from "@/lib/distance";
import { invalid } from "@/lib/errors";
import { json, mutation, readJson } from "@/lib/http/json";

/** The remembered delivery address (signed cookie) that every delivered price is computed for. */
export async function GET() {
  return json({ address: await readDeliveryAddress() });
}

/** Body: { "text": "78745" } or { "suggestionId": "...", "label": "...", "sessionToken": "..." } from autocomplete. */
export const POST = mutation(async (request) => {
  const body = (await readJson(request)) as Record<string, unknown> | null;
  const pick = (name: string) => (typeof body?.[name] === "string" ? (body[name] as string).trim().slice(0, 300) : undefined);
  const input = { suggestionId: pick("suggestionId"), label: pick("label"), text: pick("text"), sessionToken: pick("sessionToken") };
  if (!input.suggestionId && !input.text) throw invalid("Send a ZIP code or address as text, or a suggestionId from autocomplete.");
  const resolved = await getDistanceProvider().resolve(input);
  if (!resolved) throw invalid("That address could not be found.");
  await writeDeliveryAddress(resolved);
  return json({ address: resolved });
});

export const DELETE = mutation(async () => {
  await clearDeliveryAddress();
  return json({ address: null });
});
