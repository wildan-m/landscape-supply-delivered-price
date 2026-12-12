"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { AddressSuggestion } from "@/lib/distance/types";
import { MapPinIcon } from "./icons";
import { cx, inputClass } from "./ui";

export interface AddressPick {
  suggestion?: AddressSuggestion;
  text?: string;
  /** One token per autocomplete session (keystrokes plus the pick), for Google's session billing. */
  sessionToken: string;
}

interface Props {
  id?: string;
  placeholder?: string;
  defaultValue?: string;
  autoFocus?: boolean;
  large?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  onPick: (pick: AddressPick) => void;
}

/**
 * Address input with suggestions from /api/places/autocomplete, which proxies
 * to whichever distance provider is active. Accessible combobox pattern:
 * arrow keys move through suggestions, Enter picks, Escape closes.
 */
export function AddressCombobox({ id, placeholder = "Delivery address or ZIP", defaultValue = "", autoFocus, large, disabled, invalid, onPick }: Props) {
  const [query, setQuery] = useState(defaultValue);
  const [items, setItems] = useState<AddressSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const session = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inflight = useRef<AbortController | null>(null);
  const listId = useId();

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      inflight.current?.abort();
    },
    [],
  );

  async function fetchSuggestions(text: string) {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    session.current ??= crypto.randomUUID();
    setLoading(true);
    try {
      const response = await fetch(`/api/places/autocomplete?q=${encodeURIComponent(text)}&session=${session.current}`, { signal: controller.signal });
      if (!response.ok) return;
      const data = (await response.json()) as { suggestions: AddressSuggestion[] };
      setItems(data.suggestions);
      setActive(data.suggestions.length > 0 ? 0 : -1);
      setOpen(true);
    } catch {
      // Aborted by a newer keystroke, or offline: keep the previous suggestions.
    } finally {
      if (inflight.current === controller) setLoading(false);
    }
  }

  function onChange(value: string) {
    setQuery(value);
    clearTimeout(timer.current);
    const text = value.trim();
    if (text.length < 2) {
      inflight.current?.abort();
      setItems([]);
      setOpen(false);
      return;
    }
    // A short pause between keystrokes before asking keeps paid autocomplete calls down.
    timer.current = setTimeout(() => void fetchSuggestions(text), 160);
  }

  function takeSessionToken(): string {
    const token = session.current ?? crypto.randomUUID();
    session.current = null; // the next search starts a new session
    return token;
  }

  function pick(index: number) {
    const suggestion = items[index];
    if (!suggestion) return;
    setQuery(suggestion.label);
    setOpen(false);
    onPick({ suggestion, sessionToken: takeSessionToken() });
  }

  function submitTyped() {
    if (open && active >= 0 && items[active]) return pick(active);
    const text = query.trim();
    if (text) {
      setOpen(false);
      onPick({ text, sessionToken: takeSessionToken() });
    }
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(items.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      submitTyped();
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const expanded = open && items.length > 0;
  return (
    <div className="relative">
      <MapPinIcon className={cx("pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400", large ? "size-5" : "size-[18px]")} />
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        disabled={disabled}
        placeholder={placeholder}
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => items.length > 0 && setOpen(true)}
        onBlur={() => setOpen(false)}
        className={cx(inputClass, large ? "h-14 pl-11 text-base" : "h-11 pl-10", invalid && "ring-red-400")}
      />
      {loading ? (
        <span className="absolute right-3.5 top-1/2 size-4 -translate-y-1/2 animate-spin rounded-full border-2 border-stone-300 border-t-moss-600" aria-hidden="true" />
      ) : null}
      {expanded ? (
        <ul id={listId} role="listbox" className="absolute z-50 mt-1.5 max-h-80 w-full overflow-auto rounded-xl bg-white py-1.5 shadow-xl ring-1 ring-stone-200">
          {items.map((item, index) => (
            <li
              key={`${item.id}-${index}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              // Keep focus in the input so the list does not close before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(index)}
              onMouseEnter={() => setActive(index)}
              className={cx("flex cursor-pointer items-start gap-2.5 px-3.5 py-2 text-left text-sm", index === active ? "bg-moss-50" : "")}
            >
              <MapPinIcon className="mt-0.5 size-4 shrink-0 text-moss-600" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-stone-900">{item.primary}</span>
                <span className="block truncate text-stone-500">{item.secondary}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
