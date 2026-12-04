import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { LatestActa, AllAgents } from "@/components/live";

const STEPS = [
  {
    title: "You set the rules",
    body: "Five questions become a profile by code, not by a model. The profile becomes limits inside your vault: trade size, a daily cap, price impact, and the size above which a trade waits for you.",
  },
  {
    title: "A committee argues",
    body: "Each advisor you hire reads its own data and gives an opinion with a confidence. The Director decides one move. Risk can veto it. The vault refuses anything outside your limits, whoever asks.",
  },
  {
    title: "Every cycle leaves proof",
    body: "The agent pays its advisors per use from an operating budget you fund, with an itemized receipt hash on chain. Decisions are logged on Hedera and the agent's ENS name carries its last cycle.",
  },
];

export default function Home() {
  return (
    <>
      <section className="mx-auto grid max-w-[1240px] gap-12 px-5 pb-20 pt-14 md:px-8 lg:grid-cols-[1fr_1.05fr] lg:gap-16 lg:pt-24">
        <div className="lg:pt-10">
          <h1 className="display text-[clamp(3rem,6.2vw,5.6rem)]">An investor agent that answers to a committee.</h1>
          <p className="mt-7 max-w-[34rem] text-[17px] leading-relaxed text-ink-2">
            Answer five questions. Moneta gives your agent a vault on Uniswap v4, a team of AI advisors it pays per use, and a name on ENS. You keep the
            keys and the limits.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-5">
            <Link href="/create" className="btn-ink h-12 px-6 text-[15px]">
              Create an agent
              <ArrowRight size={16} aria-hidden />
            </Link>
            <Link href="/agents" className="btn-line text-[15px]">
              See the agents running now
            </Link>
          </div>
        </div>
        <LatestActa />
      </section>

      <section className="border-y rule bg-[rgb(255_255_255/0.35)]">
        <div className="mx-auto grid max-w-[1240px] gap-10 px-5 py-16 md:grid-cols-3 md:px-8">
          {STEPS.map((s) => (
            <div key={s.title}>
              <h2 className="display text-[26px]">{s.title}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-[1240px] px-5 py-16 md:px-8">
        <div className="mb-6 flex items-end justify-between gap-4">
          <h2 className="display text-[34px]">Running now</h2>
          <Link href="/create" className="btn-line text-[14px]">
            Add yours
          </Link>
        </div>
        <AllAgents />
      </section>
    </>
  );
}
