import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { AllAgents, Bands, Figures, LastBill } from "@/components/live";
import { LatestCommittee } from "@/components/committee";
import { CopyLine } from "@/components/copy";
import { Engraving } from "@/components/seal";
import { ADVISORS } from "@/lib/content";
import { API } from "@/lib/api";

const PROOF = [
  ["Uniswap v4 hook", "Prices each swap by the trader's conduct: lower fees for agents with an identity, volume and committed liquidity."],
  ["ERC-8004 identity", "Every vault is an agent with an on-chain registration that names its ENS name."],
  ["ENS name", "Each agent lives at name.moneta.eth and writes its last cycle there after every decision."],
  ["Hedera consensus log", "Decisions on Hedera are logged to a public topic, in order, with the receipt hash."],
];

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="hairlines absolute inset-0" aria-hidden />
        <div className="relative mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-16 pt-12 md:px-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-14 lg:pb-24 lg:pt-20">
          <div className="rise">
            <p className="eyebrow">Investor agents on Uniswap v4</p>
            <h1 className="display mt-6 text-[clamp(3rem,5.3vw,5.4rem)]">
              Get your own <span className="text-verdigris">investment team.</span>
            </h1>
            <p className="mt-7 max-w-[33rem] text-[17.5px] leading-relaxed text-ink-2">
              Answer five questions and Moneta puts a team to work on your money. Six AI advisors debate every move, a Director decides and an agent makes the trade, inside limits your vault enforces. You keep the keys.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-6">
              <Link href="/create" className="btn-ink h-12 pl-6 pr-4 text-[15px]">
                Create an agent
                <span className="btn-coin">
                  <ArrowRight size={14} aria-hidden />
                </span>
              </Link>
              <Link href="/agents" className="btn-line text-[15px]">
                See the agents running now
              </Link>
            </div>
          </div>
          <div className="rise" style={{ ["--i" as string]: 2 }}>
            <LatestCommittee />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 md:px-8">
        <Figures />
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 md:px-8 md:py-28">
        <div className="max-w-[44rem]">
          <p className="eyebrow">How it works</p>
          <h2 className="display mt-5 text-[clamp(2.4rem,4.4vw,3.8rem)]">
            Code sets the limits. <span className="display-soft">Models argue inside them.</span>
          </h2>
        </div>

        <div className="mt-14 grid gap-4 md:grid-cols-6">
          <article className="panel p-7 md:col-span-4 md:p-8">
            <p className="label">1 · Your rules</p>
            <h3 className="display mt-3 text-[28px]">Five answers become limits in the vault.</h3>
            <p className="mt-3 max-w-[34rem] text-[14.5px] leading-relaxed text-ink-2">
              A profile picks how much can sit in the volatile asset, the largest trade, a daily cap and the size above which a trade waits for you. The contract refuses anything outside them, whoever asks.
            </p>
            <div className="mt-8 border-t rule pt-6">
              <p className="label mb-4">Live: where each agent sits inside its band</p>
              <Bands />
            </div>
          </article>

          <article className="panel p-7 md:col-span-2 md:p-8">
            <p className="label">2 · The committee</p>
            <h3 className="display mt-3 text-[28px]">Six advisors, one Director, a Risk veto.</h3>
            <ul className="mt-6 divide-y divide-[var(--rule)] text-[13.5px]">
              {ADVISORS.map((a) => (
                <li key={a.role} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="font-medium">{a.name}</span>
                  <span className="truncate text-right text-ink-3">{a.reads.split(",")[0]}</span>
                </li>
              ))}
            </ul>
          </article>

          <article className="panel flex flex-col justify-between p-7 md:col-span-2 md:p-8">
            <div>
              <p className="label">3 · Pay per use</p>
              <h3 className="display mt-3 text-[28px]">Each cycle pays for itself.</h3>
              <p className="mt-3 text-[14px] leading-relaxed text-ink-2">The agent pays its advisors from a budget you fund, with an itemized receipt. When the market is quiet, the committee sleeps and nothing is charged.</p>
            </div>
            <div className="mt-8">
              <LastBill />
            </div>
          </article>

          <article className="panel p-7 md:col-span-2 md:p-8">
            <p className="label">4 · Proof</p>
            <h3 className="display mt-3 text-[28px]">Four places to check it.</h3>
            <dl className="mt-5 space-y-4 text-[13.5px]">
              {PROOF.map(([k, v]) => (
                <div key={k}>
                  <dt className="font-medium">{k}</dt>
                  <dd className="mt-0.5 leading-relaxed text-ink-3">{v}</dd>
                </div>
              ))}
            </dl>
          </article>

          <article className="relative overflow-hidden rounded-[16px] bg-[#0f1714] p-7 dark:bg-[#0d211a] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_0_0_1px_rgb(94_196_162/0.22),0_24px_48px_-24px_rgb(0_0_0/0.8)] text-[#e9efe9] shadow-[inset_0_1px_0_rgb(255_255_255/0.06),0_0_0_1px_rgb(255_255_255/0.06),0_24px_48px_-24px_rgb(0_0_0/0.6)] md:col-span-2 md:p-8">
            <Engraving seed="mcp" className="absolute -bottom-1/3 -right-1/3 w-[120%] opacity-50 [--engrave:rgb(94_196_162/0.25)]" />
            <div className="relative">
              <p className="text-[12.5px] text-[#8fa59b]">5 · Anywhere</p>
              <h3 className="display mt-3 text-[28px]">Ask your agent from Claude, Cursor or any MCP client.</h3>
              <p className="mt-3 text-[14px] leading-relaxed text-[#a9bab2]">Eight tools: list agents, read the last decision, estimate a month, check a name and prepare a new agent.</p>
              <div className="mt-6">
                <CopyLine text={`claude mcp add --transport http moneta ${API}/mcp`} />
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="border-t rule">
        <div className="mx-auto max-w-[1280px] px-5 py-20 md:px-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">Live</p>
              <h2 className="display mt-4 text-[clamp(2.2rem,3.6vw,3rem)]">Running now</h2>
            </div>
            <Link href="/create" className="btn-ghost">
              Add yours
            </Link>
          </div>
          <AllAgents />
        </div>
      </section>

      <section className="relative overflow-hidden border-t rule">
        <Engraving seed="moneta" className="absolute left-1/2 top-1/2 w-[min(1100px,160%)] -translate-x-1/2 -translate-y-1/2 opacity-70" />
        <div className="relative mx-auto flex max-w-[1280px] flex-col items-center px-5 py-28 text-center md:px-8">
          <h2 className="display max-w-[16ch] text-[clamp(2.6rem,5vw,4.4rem)]">Your money, your limits, its committee.</h2>
          <p className="mt-5 max-w-[30rem] text-[16px] leading-relaxed text-ink-2">Five questions and four signatures. Test tokens are free on both networks.</p>
          <Link href="/create" className="btn-accent mt-9 h-12 pl-6 pr-4 text-[15px]">
            Create an agent
            <span className="btn-coin">
              <ArrowRight size={14} aria-hidden />
            </span>
          </Link>
        </div>
      </section>
    </>
  );
}
