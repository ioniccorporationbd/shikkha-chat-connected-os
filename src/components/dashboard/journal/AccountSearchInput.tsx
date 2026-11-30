"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiChevronDown, FiSearch } from "react-icons/fi";

import type { SelectOption } from "@/lib/journal-entry/types";

/**
 * Searchable, editable account picker for the Journal Entry accounts grid —
 * mirrors the desk Journal Entry "Account" Link field: a real text input you
 * type into, with a filtered suggestion list. Presentation only (controlled
 * value/onChange), so the page keeps its own row state and handlers.
 *
 * The suggestion menu renders in a body portal with fixed positioning so the
 * accounts table's `overflow-x-auto` wrapper can neither clip it nor grow a
 * scrollbar. Keyboard (Arrow/Enter/Escape) and click-outside are built in.
 */
export default function AccountSearchInput({
  value,
  options,
  onChange,
  placeholder,
  ariaLabel,
  emptyLabel,
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  emptyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = options.find((option) => option.value === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? options.filter((option) => option.label.toLowerCase().includes(q))
      : options;
    return base.slice(0, 200);
  }, [options, query]);

  const displayValue = open ? query : selected?.label ?? "";

  // Keep the portalled menu anchored to the input while the page/table scroll.
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const el = rootRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const estimate = Math.min(264, filtered.length * 40 + 14);
      const spaceBelow = window.innerHeight - rect.bottom;
      const flipUp = spaceBelow < estimate && rect.top > spaceBelow;
      const top = flipUp ? Math.max(8, rect.top - estimate - 6) : rect.bottom + 6;
      setCoords({ top, left: rect.left, width: rect.width });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [open, filtered.length]);

  const openMenu = () => {
    setQuery("");
    setActive(0);
    setOpen(true);
  };

  const commit = (option?: SelectOption) => {
    if (option) onChange(option.value);
    setQuery("");
    setOpen(false);
  };

  // If the user typed a full account name but never clicked a suggestion,
  // resolve it on close so the value is not silently lost.
  const commitTyped = () => {
    const q = query.trim().toLowerCase();
    if (!q) return;
    const exact =
      options.find((option) => option.label.toLowerCase() === q) ||
      options.find((option) => option.value.toLowerCase() === q);
    if (exact) onChange(exact.value);
  };

  useEffect(() => {
    if (!open) return;
    const onDocPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current && rootRef.current.contains(target)) return;
      if (listRef.current && listRef.current.contains(target)) return;
      commitTyped();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocPointer);
    return () => document.removeEventListener("mousedown", onDocPointer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query, options]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const node = listRef.current.children[active] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActive((current) => Math.min(filtered.length - 1, current + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open) {
        if (filtered[active]) commit(filtered[active]);
        else if (filtered.length === 1) commit(filtered[0]);
      } else {
        openMenu();
      }
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <div className="relative">
        <FiSearch
          aria-hidden
          size={13}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]"
        />
        <input
          type="text"
          value={displayValue}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          onFocus={(event) => {
            openMenu();
            event.target.select();
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="h-10 w-full rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[var(--color-white)] pl-8 pr-8 text-[13px] text-[var(--color-primary)] outline-none transition hover:border-[var(--color-action)] focus-visible:border-[color-mix(in_srgb,var(--color-action)_50%,transparent)] focus-visible:ring-2 focus-visible:ring-[var(--color-action-ring)]"
        />
        <FiChevronDown
          aria-hidden
          size={16}
          className={`pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--color-primary)_55%,transparent)] transition-transform duration-200 ${
            open ? "rotate-180" : ""
          }`}
        />
      </div>

      {open && coords
        ? createPortal(
            <ul
              ref={listRef}
              role="listbox"
              aria-label={ariaLabel}
              style={{ position: "fixed", top: coords.top, left: coords.left, width: coords.width }}
              className="fixed z-[120] max-h-60 origin-top overflow-y-auto rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[var(--color-white)] p-1.5 shadow-[0_26px_54px_-24px_color-mix(in_srgb,var(--color-primary)_60%,transparent)]"
            >
              {filtered.length === 0 ? (
                <li className="px-3 py-2 text-[13px] text-[var(--color-muted)]">
                  {emptyLabel || "—"}
                </li>
              ) : (
                filtered.map((option, index) => {
                  const isSelected = option.value === value;
                  const isActive = index === active;
                  return (
                    <li key={option.value} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onMouseEnter={() => setActive(index)}
                        onClick={() => commit(option)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left transition ${
                          isActive ? "bg-[var(--color-action-tint)]" : "hover:bg-[var(--color-action-tint)]"
                        }`}
                      >
                        <span
                          className={`min-w-0 truncate text-[13px] ${
                            isSelected
                              ? "font-semibold text-[var(--color-action)]"
                              : "font-medium text-[var(--color-primary)]"
                          }`}
                        >
                          {option.label}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>,
            document.body
          )
        : null}
    </div>
  );
}
