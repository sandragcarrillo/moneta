"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "@phosphor-icons/react";
import { api, type SeatRecord } from "@/lib/api";
import { Avatar } from "./mx/setup";
import { ADV } from "./mx/data";

const nameOf = (seat: string) => ADV[seat as keyof typeof ADV]?.name ?? seat;
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The first lesson of a post-mortem, whether it came numbered or as plain sentences. */
function firstLesson(lessons: string) {
  const text = lessons.replace(/^\s*1\.\s*/, "");
  const cut = text.search(/\s2\.\s|(?<=\.)\s/);
  return (cut > 0 ? text.slice(0, cut) : text).trim();
}

type Firing = SeatRecord["fired"][number] & { seat: string; now: number };

/** Every advisor Moneta fired, newest first, with what its replacement learned. */
export function Firings() {
  const { data, error } = useQuery({ queryKey: ["advisors"], queryFn: api.advisors, refetchInterval: 60_000 });
  if (error) return null;
  if (!data)
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1].map((i) => (
          <div key={i} className="skeleton h-56 w-full rounded-[16px]" />
        ))}
      </div>
    );
  const fired: Firing[] = data.seats
    .flatMap((s) => s.fired.map((f) => ({ ...f, seat: s.seat, now: s.version })))
    .sort((a, b) => +new Date(b.at) - +new Date(a.at));
  const team = data.seats.filter((s) => s.seat !== "director" && s.seat !== "risk");

  return (
    <div className="space-y-4">
      {fired.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {fired.map((f) => (
            <article key={`${f.seat}-${f.version}`} className="panel flex flex-col p-6">
              <div className="flex items-center gap-3">
                <Avatar role={f.seat} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-medium">
                    {nameOf(f.seat)} was replaced
                  </p>
                  <p className="text-[13px] text-ink-3">
                    {day(f.at)} · now on version {f.version + 1}
                  </p>
                </div>
                <p className="num text-[22px] leading-none text-mx-bad" title="Average score minus 50: below 0 means its calls lost money">
                  {signed(f.judged?.edge ?? f.average - 50)}
                </p>
              </div>
              <p className="mt-4 text-[13.5px] text-ink-2">
                {f.judged ? `Its last ${f.judged.calls} calls: ${f.judged.trades} trades, ${f.judged.right === 0 ? "none" : f.judged.right} made money.` : `Scored ${f.average} out of 100.`}
              </p>
              <figure className="mt-4 flex-1 rounded-[12px] bg-wash px-4 py-3">
                <figcaption className="text-[12.5px] text-ink-3">Lesson learned</figcaption>
                <blockquote className="mt-1 text-[14px] leading-relaxed">{firstLesson(f.lessons)}</blockquote>
              </figure>
              {f.ens && (
                <a href={f.ens} target="_blank" rel="noreferrer" className="btn-line mt-5 self-start text-[13.5px]">
                  View on chain
                  <ArrowUpRight size={13} aria-hidden />
                </a>
              )}
            </article>
          ))}
        </div>
      )}
      <div className="panel flex flex-wrap items-center gap-x-6 gap-y-3 px-6 py-4 text-[13.5px]">
        <span className="text-ink-3">On the team now</span>
        {team.map((s) => (
          <span key={s.seat} className="flex items-center gap-2">
            <Avatar role={s.seat} size={22} />
            {nameOf(s.seat)} v{s.version}
            <span className="num text-ink-3">{s.judged?.edge == null ? "new" : signed(s.judged.edge)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
