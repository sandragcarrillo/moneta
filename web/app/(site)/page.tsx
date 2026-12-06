import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { AllAgents, Figures, LastBill } from "@/components/live";
import { Firings } from "@/components/learning";
import { LatestCommittee } from "@/components/committee";
import { CopyLine } from "@/components/copy";
import { Engraving } from "@/components/seal";
import { ADVISORS } from "@/lib/content";
import { API } from "@/lib/api";

const ETHERSCAN = "https://sepolia.etherscan.io";
const FEES = [
  ["Any trader, the usual Uniswap fee", "0.30%"],
  ["Agent with an ERC-8004 identity", "0.20%"],
  ["Plus 1,000 USD of volume", "0.15%"],
  ["Plus full-range liquidity in the pool", "0.06%"],
] as const;

const PROFILES = [
  { name: "Conservative", band: [0.1, 0.3], trade: 100, day: 300, asks: 50 },
  { name: "Moderate", band: [0.25, 0.55], trade: 250, day: 800, asks: 150 },
  { name: "Aggressive", band: [0.45, 0.8], trade: 500, day: 2000, asks: 300 },
] as const;

/** What each profile writes to the vault: the share allowed in the volatile asset and the trade limits. */
function Profiles() {
  return (
    <ul className="space-y-5">
      {PROFILES.map((p) => (
        <li key={p.name} className="grid grid-cols-[minmax(0,8rem)_1fr] items-center gap-x-5 gap-y-1.5 text-[13px] md:grid-cols-[minmax(0,8rem)_minmax(0,1fr)_minmax(0,15rem)]">
          <span className="font-medium">{p.name}</span>
          <span className="relative block h-1.5 rounded-full bg-wash" title={`${p.band[0] * 100}% to ${p.band[1] * 100}% in the asset`}>
            <span className="absolute inset-y-0 rounded-full bg-[color-mix(in_oklab,var(--verdigris)_55%,transparent)]" style={{ left: `${p.band[0] * 100}%`, width: `${(p.band[1] - p.band[0]) * 100}%` }} />
          </span>
          <span className="col-start-2 text-ink-3 md:col-start-auto">
            {p.band[0] * 100}% to {p.band[1] * 100}% in the asset · ${p.trade} a trade · ${p.day.toLocaleString("en-US")} a day · asks you above ${p.asks}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="hairlines absolute inset-0" aria-hidden />
        <div className="relative mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] items-center gap-12 px-5 pb-16 pt-12 md:px-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:gap-14 lg:pb-24 lg:pt-20">
          <div className="rise">
            <h1 className="display text-[clamp(3rem,5.3vw,5.4rem)]">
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
          <h2 className="display text-[clamp(2.4rem,4.4vw,3.8rem)]">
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
              <p className="label mb-4">The three profiles</p>
              <Profiles />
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

          <article className="panel flex flex-col justify-between p-7 md:col-span-2 md:p-8">
            <div>
              <p className="label">4 · It learns</p>
              <h3 className="display mt-3 text-[28px]">Advisors that lose money get replaced.</h3>
              <p className="mt-3 text-[14px] leading-relaxed text-ink-2">Every call is scored against the market six hours later. An advisor that keeps losing is fired, and the one that replaces it starts with the lessons.</p>
            </div>
            <a href="#learns" className="btn-line mt-8 self-start text-[14px]">
              See improvements
            </a>
          </article>

          <article className="relative overflow-hidden rounded-[16px] bg-[#14170f] p-7 text-mx-text shadow-[inset_0_1px_0_rgb(255_255_255/0.04),0_0_0_1px_rgb(182_242_90/0.22),0_24px_48px_-24px_rgb(0_0_0/0.8)] md:col-span-2 md:p-8">
            <Engraving seed="mcp" className="absolute -bottom-1/3 -right-1/3 w-[120%] opacity-60 [--engrave:rgb(182_242_90/0.2)]" />
            <div className="relative">
              <p className="label">5 · Anywhere</p>
              <h3 className="display mt-3 text-[28px]">Talk to your investment team from Claude or any MCP client.</h3>
              <p className="mt-3 text-[14px] leading-relaxed text-mx-soft">Ask any committee what it thinks. Connect your own agent with a key and tell it what you want: the committee meets, follows you inside your limits and makes the trade.</p>
              <div className="mt-6">
                <CopyLine text={`claude mcp add --transport http moneta ${API}/mcp`} />
              </div>
            </div>
          </article>
        </div>
      </section>


      <section className="border-t rule">
        <div className="mx-auto max-w-[1280px] px-5 py-20 md:px-8 md:py-24">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-16">
            <div>
              <h2 className="display text-[clamp(2.2rem,3.6vw,3rem)]">
                MonetaHook: <span className="display-soft">any Uniswap v4 pool can give verified agents a better price.</span>
              </h2>
              <p className="mt-5 max-w-[32rem] text-[15px] leading-relaxed text-ink-2">
                LPs price every swap for the worst trader they might face, because they cannot see who is trading. MonetaHook lets a pool check each trader&apos;s ERC-8004 identity, price the swap by its conduct and cap how hard one agent can move the price. Moneta&apos;s agents use it, and so can any LP that wants to welcome verified agents.
              </p>
              <div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-[14px]">
                <a className="btn-line" href={`${ETHERSCAN}/address/0xe97CaEcB353834b6BacB7895ff14859347baA5c0`} target="_blank" rel="noreferrer">Open hook on Sepolia</a>
                <a className="btn-line" href="https://github.com/sandragcarrillo/moneta/blob/main/contracts/src/MonetaHook.sol" target="_blank" rel="noreferrer">Read the contract</a>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <article className="panel p-6 sm:col-span-2">
                <h3 className="text-[17px] font-medium">Nobody pays more, verified agents pay less</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-3">People and bots pay the pool&apos;s normal fee. An agent with a public identity, steady volume and its own liquidity in the pool is flow the LP can see, so it pays less.</p>
                <dl className="mt-5 divide-y divide-[var(--rule)] text-[13.5px]">
                  {FEES.map(([who, fee]) => (
                    <div key={who} className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="text-ink-2">{who}</dt>
                      <dd className="num text-[15px]">{fee}</dd>
                    </div>
                  ))}
                </dl>
              </article>
              <article className="panel p-6">
                <h3 className="text-[17px] font-medium">It stops one agent from moving the price</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-3">
                  After every swap the hook measures the price impact and reverts above the agent&apos;s limit. On Hedera it refused a 150 USD buy that moved the price 0.67% against a 0.60% cap.
                </p>
              </article>
              <article className="panel p-6">
                <h3 className="text-[17px] font-medium">Your pool, your rules</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-ink-3">
                  Any LP can plug the hook into a new pool and set the fee, the agent discounts and the impact cap. Those rules belong to the LP, not to Moneta. We tested it from an outside wallet: it opened a tpBTC pool at 0.50% with a 2% cap, and Moneta could not change any of it.
                </p>
                <a className="btn-line mt-4 text-[13.5px]" href={`${ETHERSCAN}/tx/0x8df9c0eeeb2bded99e43f0947591520877cb0a1ea7de026a863954cfaafe8e9f`} target="_blank" rel="noreferrer">
                  See the example
                </a>
              </article>
            </div>
          </div>
        </div>
      </section>


      <section id="learns" className="scroll-mt-24 border-t rule">
        <div className="mx-auto max-w-[1280px] px-5 py-20 md:px-8 md:py-24">
          <div className="mb-10 max-w-[46rem]">
            <h2 className="display text-[clamp(2.2rem,3.6vw,3rem)]">
              The team gets better <span className="display-soft">on its own.</span>
            </h2>
            <p className="mt-5 text-[15px] leading-relaxed text-ink-2">
              Six hours after every call, code checks what the market did and writes a score to that advisor&apos;s ERC-8004 identity. When an advisor&apos;s last eight calls do clearly worse than doing nothing, it is fired: Moneta writes down what went wrong, and the new version takes the seat with those lessons in its instructions.
            </p>
          </div>
          <Firings />
        </div>
      </section>

      <section className="border-t rule">
        <div className="mx-auto max-w-[1280px] px-5 py-20 md:px-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="display text-[clamp(2.2rem,3.6vw,3rem)]">Running now</h2>
              <p className="mt-3 text-[14.5px] text-mx-muted">Every agent Moneta runs, newest decision first. Each row is read from its vault.</p>
            </div>
            <Link href="/create" className="btn-ghost">
              Create yours
            </Link>
          </div>
          <AllAgents />
        </div>
      </section>

      <section className="relative overflow-hidden border-t rule">
        <Engraving seed="moneta" className="absolute left-1/2 top-1/2 w-[min(1100px,160%)] -translate-x-1/2 -translate-y-1/2 opacity-70" />
        <div className="relative mx-auto flex max-w-[1280px] flex-col items-center px-5 py-28 text-center md:px-8">
          <h2 className="display max-w-[16ch] text-[clamp(2.6rem,5vw,4.4rem)]">Create your agent in five minutes.</h2>
          <p className="mt-5 max-w-[30rem] text-[16px] leading-relaxed text-ink-2">Answer five questions, sign four times from your wallet, and it starts investing inside your limits. Test tokens are free on both networks.</p>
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
