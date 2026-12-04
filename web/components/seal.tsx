import { rosette } from "@/lib/guilloche";

/** An agent's coin seal: a guilloché die unique to its name or vault. */
export function Seal({ seed, size = 40, layers = 2, detail = 48, className = "" }: { seed: string; size?: number; layers?: number; detail?: number; className?: string }) {
  const { paths } = rosette(seed, 100, layers, detail);
  return (
    <span className={`seal relative inline-grid shrink-0 place-items-center rounded-full ${className}`} style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="-4 -4 108 108" width={size} height={size} className="absolute inset-0">
        <circle cx="50" cy="50" r="52" fill="var(--seal-bg)" />
        <circle cx="50" cy="50" r="49.5" fill="none" stroke="var(--seal-rim)" strokeWidth="1.6" strokeDasharray="1.4 1.8" />
        {paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="var(--seal-line)" strokeWidth={size > 80 ? 0.35 : 0.7} strokeOpacity={i === 0 ? 0.9 : 0.65} />
        ))}
      </svg>
    </span>
  );
}

/** A big faint rosette for backgrounds. Rotates slowly unless the visitor prefers less motion. */
export function Engraving({ seed, className = "" }: { seed: string; className?: string }) {
  const { paths } = rosette(seed, 100, 4, 140);
  return (
    <svg viewBox="0 0 100 100" className={`engraving pointer-events-none ${className}`} aria-hidden>
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--engrave)" strokeWidth="0.12" />
      ))}
    </svg>
  );
}
