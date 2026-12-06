"use client";
import { useRef, useState, type ComponentType } from "react";
import {
  ArrowUUpLeft,
  CalendarDots,
  CaretLeft,
  CaretRight,
  CurrencyCircleDollar,
  Drop,
  Pause,
  ShieldWarning,
  ShoppingCartSimple,
  Target,
  type IconProps,
} from "@phosphor-icons/react";
import type { Agent } from "@/lib/api";
import { band, money } from "./data";

type Move = { name: string; icon: ComponentType<IconProps>; tint: [string, string]; figure?: string; unit?: string; rule: string };
export type Look = { icon: ComponentType<IconProps>; tint: [string, string] };

/** One icon and tint per move, shared by the strip, the history and the latest decision. */
export const LOOK = {
  buy: { icon: ShoppingCartSimple, tint: ["#22301A", "#C6F27A"] },
  sell: { icon: CurrencyCircleDollar, tint: ["#3A1D1D", "#F5A8A0"] },
  dca: { icon: CalendarDots, tint: ["#1B2738", "#A8C8F5"] },
  stop_loss: { icon: ShieldWarning, tint: ["#3A2E16", "#F2C46B"] },
  take_profit: { icon: Target, tint: ["#173230", "#8FE3D2"] },
  add_liquidity: { icon: Drop, tint: ["#2A2340", "#C9B8F5"] },
  remove_liquidity: { icon: ArrowUUpLeft, tint: ["#36202C", "#F2B1CF"] },
  hold: { icon: Pause, tint: ["#26282C", "#C4C7CC"] },
} satisfies Record<string, Look>;

/** A tinted square with the move's duotone icon. */
export function MoveIcon({ look, size = 40 }: { look: Look; size?: number }) {
  const Icon = look.icon;
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3), background: look.tint[0], color: look.tint[1], boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${look.tint[1]} 22%, transparent)` }}
    >
      <Icon size={Math.round(size * 0.52)} weight="duotone" />
    </span>
  );
}

/** Everything the agent is allowed to do, as a strip you scroll sideways. */
export function MovesStrip({ a, mine, mix }: { a: Agent; mine: boolean; mix: string }) {
  const p = a.policy!;
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const installment = Math.min(p.maxTradeUsd, p.approvalAboveUsd || p.maxTradeUsd);
  const owner = mine ? "your" : "the owner's";

  const moves: Move[] = [
    { name: "Buy", ...LOOK.buy, figure: `$${money(p.maxTradeUsd)}`, unit: "per trade", rule: `Up to $${money(p.dailyCapUsd)} a day. Above $${money(p.approvalAboveUsd)} it waits for ${owner} signature.` },
    { name: "Sell", ...LOOK.sell, figure: band(p.assetBand), unit: `in ${a.asset}`, rule: `Sells when ${a.asset} runs above its target share. Same limits as buying.` },
    { name: "Buy in installments", ...LOOK.dca, figure: `$${money(installment)}`, unit: "per installment", rule: "A DCA plan: code buys each one when it is due, inside the daily cap." },
    { name: "Stop loss", ...LOOK.stop_loss, figure: "15 min", unit: "between checks", rule: `Sells part of the ${a.asset} if the price falls to a level the committee set.` },
    { name: "Take profit", ...LOOK.take_profit, figure: "15 min", unit: "between checks", rule: `Sells part of the ${a.asset} when the price reaches a target, so the gain is kept.` },
    { name: "Move profit to pool", ...LOOK.add_liquidity, figure: band(p.lpBand), unit: "in the pool", rule: "Realized profit becomes liquidity in the Moneta pool and earns its fees." },
    { name: "Pull from pool", ...LOOK.remove_liquidity, rule: "Brings liquidity back to the vault when the pool share runs above its band or the portfolio needs it." },
    { name: "Hold", ...LOOK.hold, figure: "$0", unit: "spent", rule: "When the market barely moves, the committee is not woken and nothing is paid." },
  ];

  const onScroll = () => {
    const el = strip.current;
    if (!el) return;
    setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 8 });
  };
  const go = (dir: 1 | -1) => strip.current?.scrollBy({ left: dir * 252, behavior: "smooth" });
  const fade = edge.end
    ? edge.start
      ? "none"
      : "linear-gradient(to right, transparent, black 6%)"
    : edge.start
      ? "linear-gradient(to right, black 82%, transparent)"
      : "linear-gradient(to right, transparent, black 6%, black 82%, transparent)";

  return (
    <section className="mx-card flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[18px] font-bold">{mine ? "What your agent can do" : "What this agent can do"}</h3>
          <p className="mt-0.5 text-[13px] text-mx-muted">
            {a.asset} on {a.networkLabel} · max price impact {p.maxImpactBps / 100}%, enforced by MonetaHook
          </p>
        </div>
        <div className="flex gap-2">
          {([-1, 1] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => go(d)}
              disabled={d < 0 ? edge.start : edge.end}
              aria-label={d < 0 ? "Previous moves" : "More moves"}
              className="grid size-9 cursor-pointer place-items-center rounded-full border border-mx-line text-mx-soft transition-colors hover:border-mx-edge hover:text-mx-text disabled:cursor-default disabled:opacity-35"
            >
              {d < 0 ? <CaretLeft size={15} weight="bold" /> : <CaretRight size={15} weight="bold" />}
            </button>
          ))}
        </div>
      </div>

      <div
        ref={strip}
        onScroll={onScroll}
        className="-mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ maskImage: fade, WebkitMaskImage: fade }}
      >
        {moves.map((m) => {
          return (
            <article key={m.name} className="mx-well flex w-[240px] shrink-0 snap-start flex-col">
              <div className="flex items-center gap-3">
                <MoveIcon look={m} />
                <p className="text-[15px] font-semibold leading-tight">{m.name}</p>
              </div>
              {m.figure && (
                <p className="mt-4 flex items-baseline gap-1.5">
                  <span className="mx-num text-[22px] font-semibold leading-none" style={{ color: m.tint[1] }}>
                    {m.figure}
                  </span>
                  <span className="text-[12.5px] text-mx-muted">{m.unit}</span>
                </p>
              )}
              <p className={`${m.figure ? "mt-2" : "mt-4"} text-[13px] leading-[1.45] text-mx-soft`}>{m.rule}</p>
            </article>
          );
        })}
      </div>

      <p className="max-w-[70ch] text-[13px] leading-normal text-mx-soft">{mix}</p>
    </section>
  );
}
