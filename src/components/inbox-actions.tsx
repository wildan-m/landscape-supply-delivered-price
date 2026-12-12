"use client";

import { useState, useTransition } from "react";
import { updateInbox } from "@/app/actions/yard";
import type { InboxStatus } from "@/lib/services/requests";
import { Button, inputClass } from "./ui";

/** Reply, close and reopen controls for one request or inquiry in the yard inbox. */
export function InboxActions({ kind, id, status, hasReply }: { kind: "request" | "inquiry"; id: string; status: InboxStatus; hasReply: boolean }) {
  const [replying, setReplying] = useState(status === "new");
  const [reply, setReply] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send(next: InboxStatus, text?: string) {
    setError(null);
    startTransition(async () => {
      const result = await updateInbox(kind, id, { status: next, reply: text });
      if (!result.ok) setError(result.error);
      else {
        setReply("");
        setReplying(false);
      }
    });
  }

  if (status === "closed") {
    return (
      <div className="flex justify-end">
        <Button variant="secondary" size="sm" disabled={pending} onClick={() => send(hasReply ? "replied" : "new")}>
          Reopen
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {replying ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            send("replied", reply);
          }}
          className="space-y-2"
        >
          <label htmlFor={`reply-${id}`} className="sr-only">
            Reply
          </label>
          <textarea
            id={`reply-${id}`}
            rows={2}
            maxLength={2000}
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            placeholder={kind === "request" ? "Confirm a delivery window, or explain what you need" : "Answer the buyer's question"}
            className={inputClass}
          />
          <div className="flex flex-wrap justify-end gap-2">
            {status === "replied" ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setReplying(false)}>
                Cancel
              </Button>
            ) : null}
            <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={() => send("closed")}>
              Close
            </Button>
            <Button type="submit" size="sm" disabled={pending || reply.trim() === ""}>
              {pending ? "Sending..." : "Send reply"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => setReplying(true)}>
            Reply again
          </Button>
          <Button variant="secondary" size="sm" disabled={pending} onClick={() => send("closed")}>
            Close
          </Button>
        </div>
      )}
      {error ? (
        <p className="text-right text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
