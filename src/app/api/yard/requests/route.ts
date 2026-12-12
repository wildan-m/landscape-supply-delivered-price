import { getViewer } from "@/lib/auth/viewer";
import { json, reader } from "@/lib/http/json";
import { INBOX_STATUSES, type InboxStatus, listYardRequests } from "@/lib/services/requests";

/** GET /api/yard/requests?status=new — delivery requests sent to the manager's yard. */
export const GET = reader(async (request) => {
  const status = new URL(request.url).searchParams.get("status");
  const filter = (INBOX_STATUSES as readonly string[]).includes(status ?? "") ? (status as InboxStatus) : null;
  return json({ requests: await listYardRequests(await getViewer(), filter) });
});
