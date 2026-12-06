"use client";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Question } from "@phosphor-icons/react";

const W = 260;

/** A small "?" next to a label. Hover, focus or tap shows one plain line about what the number means. */
export function Help({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const [pinned, setPinned] = useState(false);
  const [hover, setHover] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const open = pinned || hover;

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const vw = document.documentElement.clientWidth;
    const width = Math.min(W, vw - 24);
    const left = Math.min(Math.max(12, r.left + r.width / 2 - width / 2), vw - width - 12);
    const below = r.top < 140;
    setAt({ left, top: below ? r.bottom + 8 : r.top - 8, below });
  };

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setPinned(false);
      setHover(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    const away = (e: PointerEvent) => {
      if (!btn.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("scroll", close, { capture: true, passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", away);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", away);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={`What is ${label.charAt(0).toLowerCase()}${label.slice(1)}?`}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onPointerEnter={(e) => {
          if (e.pointerType !== "mouse") return;
          place();
          setHover(true);
        }}
        onPointerLeave={(e) => e.pointerType === "mouse" && setHover(false)}
        onFocus={() => {
          place();
          setPinned(true);
        }}
        onBlur={() => setPinned(false)}
        onClick={() => {
          place();
          setPinned(true);
        }}
        className="relative -my-1 inline-grid size-5 shrink-0 cursor-help place-items-center rounded-full align-middle text-mx-muted/70 transition-colors hover:text-mx-soft focus-visible:text-mx-soft after:absolute after:-inset-2.5 after:content-['']"
      >
        <Question size={14} weight="bold" aria-hidden />
      </button>
      {open &&
        at &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className="mx-tip pointer-events-none fixed z-50 rounded-[10px] border border-mx-edge bg-[#1d2025] px-3 py-2 text-left text-[12.5px] font-normal normal-case leading-[1.45] tracking-normal text-mx-soft shadow-[0_12px_32px_rgb(0_0_0/0.55)]"
            style={{ left: at.left, top: at.top, width: Math.min(W, document.documentElement.clientWidth - 24), transform: at.below ? undefined : "translateY(-100%)" }}
          >
            {children}
          </span>,
          document.querySelector(".mx") ?? document.body,
        )}
    </>
  );
}

/** A label with its help mark: "Portfolio value (?)". */
export function Label({ text, help, className = "" }: { text: string; help?: React.ReactNode; className?: string }) {
  // The mark stays on the line of the last word.
  const cut = text.lastIndexOf(" ");
  const head = cut > 0 ? text.slice(0, cut) : "";
  const last = cut > 0 ? text.slice(cut + 1) : text;
  return (
    <span className={`text-[13px] text-mx-muted ${className}`}>
      {head && `${head} `}
      <span className="whitespace-nowrap">
        {last}
        {help && (
          <span className="ml-1 inline-block align-middle">
            <Help label={text}>{help}</Help>
          </span>
        )}
      </span>
    </span>
  );
}
