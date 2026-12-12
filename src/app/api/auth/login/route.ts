import { authenticate } from "@/lib/auth/accounts";
import { getViewer, requestIp, startSession } from "@/lib/auth/viewer";
import { json, mutation, readJson } from "@/lib/http/json";

/** JSON sign-in for API clients. Sets the same httpOnly session cookie as the sign-in page. */
export const POST = mutation(async (request) => {
  const body = (await readJson(request)) as { email?: unknown; password?: unknown } | null;
  const { userId, role } = await authenticate({ email: body?.email, password: body?.password }, await requestIp());
  await startSession(userId);
  return json({ user: { id: userId, role } });
});

export async function GET() {
  const viewer = await getViewer();
  return json({ signedIn: !!viewer });
}
