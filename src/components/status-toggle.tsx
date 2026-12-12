"use client";

import { useState, useTransition } from "react";
import { changeListingStatus } from "@/app/actions/yard";
import { PauseIcon, PlayIcon } from "./icons";
import { buttonClass } from "./ui";

/** Pause or resume a listing in place. Pausing hides it from browse and stops new requests. */
export function StatusToggle({ listingId, status }: { listingId: string; status: "active" | "paused" }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const next = status === "active" ? "paused" : "active";
  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await changeListingStatus(listingId, next);
            setError(result.ok ? null : result.error);
          })
        }
        className={buttonClass("secondary", "sm")}
      >
        {status === "active" ? <PauseIcon className="size-4" /> : <PlayIcon className="size-4" />}
        {pending ? "Saving..." : status === "active" ? "Pause" : "Resume"}
      </button>
      {error ? (
        <span className="mt-1 text-xs text-red-700" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
