import { getViewer } from "@/lib/auth/viewer";
import { json } from "@/lib/http/json";

export async function GET() {
  const viewer = await getViewer();
  if (!viewer) return json({ user: null });
  return json({
    user: { id: viewer.userId, email: viewer.email, displayName: viewer.displayName, role: viewer.role, yard: viewer.yardId ? { id: viewer.yardId, name: viewer.yardName } : null },
  });
}
