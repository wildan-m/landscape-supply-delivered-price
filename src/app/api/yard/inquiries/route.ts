import { getViewer } from "@/lib/auth/viewer";
import { json, reader } from "@/lib/http/json";
import { listYardInquiries } from "@/lib/services/inquiries";
import { INBOX_STATUSES, type InboxStatus } from "@/lib/services/requests";

export const GET = reader(async (request) => {
  const status = new URL(request.url).searchParams.get("status");
  const filter = (INBOX_STATUSES as readonly string[]).includes(status ?? "") ? (status as InboxStatus) : null;
  return json({ inquiries: await listYardInquiries(await getViewer(), filter) });
});
