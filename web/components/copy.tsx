"use client";
import { useState } from "react";
import { Check, Copy } from "@phosphor-icons/react";

export function CopyLine({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-[12px] bg-[rgb(255_255_255/0.06)] py-1.5 pl-3.5 pr-1.5 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1)]">
      <code className="num min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-[12.5px] text-[#d9e6df] [scrollbar-width:none]">{text}</code>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1600);
        }}
        className="grid size-8 shrink-0 place-items-center rounded-[9px] text-[#d9e6df] transition-colors hover:bg-[rgb(255_255_255/0.1)]"
        aria-label={done ? "Copied" : "Copy command"}
      >
        {done ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
      </button>
    </div>
  );
}
