"use client";
import { useEffect, useSyncExternalStore } from "react";
import { Desktop, Moon, Sun } from "@phosphor-icons/react";

type Mode = "system" | "light" | "dark";
const KEY = "moneta-theme";
const NEXT: Record<Mode, Mode> = { system: "light", light: "dark", dark: "system" };
const LABEL: Record<Mode, string> = { system: "Theme follows your system", light: "Light theme", dark: "Dark theme" };

/** Runs before paint (inlined in <head>) so the page never flashes the wrong theme. */
export const themeScript = `(()=>{try{var m=localStorage.getItem("${KEY}")||"system";var d=m==="dark"||(m==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;

function apply(mode: Mode) {
  const dark = mode === "dark" || (mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn));
const read = () => (localStorage.getItem(KEY) as Mode) || "system";

export function ThemeToggle() {
  const mode = useSyncExternalStore(subscribe, read, () => null);

  useEffect(() => {
    if (mode !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [mode]);

  const cycle = () => {
    const next = NEXT[mode ?? "system"];
    localStorage.setItem(KEY, next);
    apply(next);
    listeners.forEach((fn) => fn());
  };

  const Icon = mode === "light" ? Sun : mode === "dark" ? Moon : Desktop;
  return (
    <button
      type="button"
      onClick={cycle}
      className="grid size-10 place-items-center rounded-full text-ink-2 transition-colors hover:bg-wash hover:text-ink"
      aria-label={`${LABEL[mode ?? "system"]}. Click to change.`}
      title={LABEL[mode ?? "system"]}
    >
      <Icon size={18} aria-hidden />
    </button>
  );
}
