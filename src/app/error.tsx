"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui";

/** Unexpected errors. Details stay in the server log; the digest ties this screen to the log entry. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center sm:py-24">
      <p className="text-sm font-semibold text-red-700">Something went wrong</p>
      <h1 className="mt-1 text-2xl font-bold tracking-tight text-stone-900">We could not load this page</h1>
      <p className="mt-2 text-[15px] text-stone-600">Try again in a moment.{error.digest ? ` Reference: ${error.digest}` : ""}</p>
      <Button className="mt-6" onClick={() => reset()}>
        Try again
      </Button>
    </div>
  );
}
