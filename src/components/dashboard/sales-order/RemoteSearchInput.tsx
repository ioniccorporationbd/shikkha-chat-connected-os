"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiChevronDown, FiSearch } from "react-icons/fi";

import type { SelectOption } from "@/lib/sales-order/types";

interface RemoteSearchInputProps {
  /** Selected value (empty when nothing is picked yet). */
  value: string;
  /** Label to show for the current selection. */
  selectedLabel?: string;
  /** Loads suggestions for the typed text (empty string = recent rows). */
  fetchOptions: (txt: string) => Promise<SelectOption[]>;
  onPick: (option: SelectOption | null) => void;
  placeholder: string;
  ariaLabel: string;
  id?: string;
  emptyLabel?: string;
  disabled?: boolean;
  validate?: () => boolean;
}

const DEBOUNCE_MS = 250;
const LIMIT_HINT = 20;
/** Matches the list's `max-h-60` so the flip test uses the real menu height. */
const MENU_MAX_HEIGHT = 240;

/**
 * Link-style searchable field used by the Sales Order form (customer + item
 * code). The option list is loaded from the portal's own API on each keystroke
 * (debounced), so thousands of customers/items never ride in the page payload —
 * the same behaviour as a desk Link field. The menu is portalled to `document.body`
 * so it is never clipped by the items table's horizontal scroll container.
 */
export function RemoteSearchInput({
  value,
  selectedLabel,
  fetchOptions,
  onPick,
  placeholder,
  ariaLabel,
  id,
  emptyLabel,
  disabled,
  validate,
}: RemoteSearchInputProps) {
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<SelectOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    /** Open upwards when there is no room below — keeps the menu on screen. */
    flip: boolean;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);

  const displayValue = open ? typed : selectedLabel || value;

  const load = (txt: string) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setFailed(false);
    void fetchOptions(txt)
      .then((rows) => {
        if (requestRef.current !== requestId) return;
        setOptions(rows.slice(0, LIMIT_HINT));
        setActive(0);
      })
      .catch(() => {
        if (requestRef.current !== requestId) return;
        setOptions([]);
        setFailed(true);
      })
      .finally(() => {
        if (requestRef.current === requestId) setLoading(false);
      });
  };

  const placeMenu = () => {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect) return;
    // The list is portalled and fixed-positioned, so on a short viewport a field
    // near the bottom would push the whole menu off screen. Flip it above the
    // field whenever there is more room up there than down below.
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const flip = spaceBelow < MENU_MAX_HEIGHT + 12 && spaceAbove > spaceBelow;
    setCoords({
      top: flip ? rect.top - 6 : rect.bottom + 6,
      left: rect.left,
      width: rect.width,
      flip,
    });
  };

  const openMenu = (seed?: string) => {
    if (disabled) return;
    placeMenu();
    setOpen(true);
    setTyped(seed ?? "");
    load(seed ?? "");
  };

  // Debounced reload while the user types.
  useEffect(() => {
    if (!open) return;
    const handle = window.setTimeout(() => load(typed), DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, open]);

  const commit = (option: SelectOption | null) => {
    onPick(option);
    setOpen(false);
    setTyped("");
  };

  useEffect(() => {
    if (!open) return;
    const onDocPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      // Leaving the field without picking keeps the previous selection.
      setOpen(false);
      setTyped("");
    };
    const onScrollOrResize = () => placeMenu();
    document.addEventListener("mousedown", onDocPointer);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onDocPointer);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const node = listRef.current.children[active] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest" });
  }, [active, open, options.length]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActive((current) => Math.min(options.length - 1, current + 1));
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
        if (options[active]) commit(options[active]);
        else if (options.length === 1) commit(options[0]);
      } else {
        openMenu();
      }
    } else if (event.key === "Escape") {
      setOpen(false);
      setTyped("");
    }
  };

  const invalid = useMemo(() => (validate ? !validate() : false), [validate]);

  return (
    <div ref={rootRef} className="relative">
      <div className="relative">
        <FiSearch
          aria-hidden
          size={13}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[color-mix(in_srgb,var(--color-primary)_45%,transparent)]"
        />
        <input
          id={id}
          ref={inputRef}
          type="text"
          value={displayValue}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          disabled={disabled}
          onFocus={(event) => {
            openMenu();
            event.target.select();
          }}
          onChange={(event) => {
            setTyped(event.target.value);
            if (!open) {
              placeMenu();
              setOpen(true);
            }
          }}
          onKeyDown={onKeyDown}
          className="h-10 w-full rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_18%,transparent)] bg-[var(--color-white)] pl-8 pr-8 text-[13px] text-[var(--color-primary)] outline-none transition hover:border-[var(--color-action)] focus-visible:border-[color-mix(in_srgb,var(--color-action)_50%,transparent)] focus-visible:ring-2 focus-visible:ring-[var(--color-action-ring)] disabled:cursor-not-allowed disabled:opacity-60"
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
              style={{
                position: "fixed",
                top: coords.top,
                left: coords.left,
                width: coords.width,
                transform: coords.flip ? "translateY(-100%)" : undefined,
              }}
              className="fixed z-[120] max-h-60 origin-top overflow-y-auto rounded-2xl border border-[color-mix(in_srgb,var(--color-primary)_16%,transparent)] bg-[var(--color-white)] p-1.5 shadow-[0_26px_54px_-24px_color-mix(in_srgb,var(--color-primary)_60%,transparent)]"
            >
              {loading ? (
                <li className="px-3 py-2 text-[13px] text-[var(--color-muted)]">…</li>
              ) : failed ? (
                <li className="px-3 py-2 text-[13px] text-[var(--color-muted)]">
                  {emptyLabel || "—"}
                </li>
              ) : options.length === 0 ? (
                <li className="px-3 py-2 text-[13px] text-[var(--color-muted)]">
                  {emptyLabel || "—"}
                </li>
              ) : (
                options.map((option, index) => {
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

      {invalid ? (
        <p className="mt-1.5 text-[11px] font-medium text-[color-mix(in_srgb,var(--color-danger,#c0392b)_80%,transparent)]">
          {ariaLabel} is required.
        </p>
      ) : null}
    </div>
  );
}
