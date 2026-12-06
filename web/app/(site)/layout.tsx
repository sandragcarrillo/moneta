import { Suspense } from "react";
import Link from "next/link";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { AppNav, Logo } from "@/components/mx/shell";
import { API } from "@/lib/api";

const grotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["500", "700"] });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400", "500", "600"] });
const jet = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["400", "500"] });

// The landing wears the app's skin: same header, graphite surfaces, one lime accent. .mx-site maps the landing's
// tokens onto that palette (globals.css), so its components did not need rewriting.
const SEPOLIA = "https://sepolia.etherscan.io/address";
const HASHSCAN = "https://hashscan.io/testnet/contract";
const CONTRACTS = [
  ["MonetaHook on Sepolia", `${SEPOLIA}/0x01ebBb0f1E7a9F4aD8eE2970026b95FaBB64A5c0`],
  ["MonetaHook on Hedera", `${HASHSCAN}/0xAEf0a6910FfcB72426fB666eb8D8c76dd9f8e5c0`],
  ["Open MonetaHook", `${SEPOLIA}/0xe97CaEcB353834b6BacB7895ff14859347baA5c0`],
  ["MonetaFactory on Sepolia", `${SEPOLIA}/0x6E0D9C4281da7eFD78e0d92AcC97fA2D2e4B3708`],
  ["MonetaFactory on Hedera", `${HASHSCAN}/0xFf96064A0AE6FDEB03756324E4aD3D59C75F10E7`],
  ["MonetaGuard (Falcon)", `${SEPOLIA}/0x98Fc7D40950F95887aA20851991442940fC0f007`],
  ["Decision log on Hedera", "https://hashscan.io/testnet/topic/0.0.11731355"],
] as const;

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className={`mx mx-site ${grotesk.variable} ${inter.variable} ${jet.variable} flex flex-1 flex-col`}>
      <header className="sticky top-0 z-30 border-b border-mx-line bg-[rgb(14_15_17/0.82)] backdrop-blur-xl">
        <div className="mx-auto flex h-[68px] w-full max-w-[1280px] items-center justify-between gap-3 px-5 md:px-8">
          <Link href="/" className="flex shrink-0 items-center gap-2.5 sm:gap-3" aria-label="Moneta home">
            <Logo size={36} />
            <span className="font-grotesk text-[20px] font-medium tracking-[-0.02em] sm:text-[22px]">Moneta</span>
          </Link>
          {/* AppNav reads the path, which is only known at request time. */}
          <Suspense fallback={<span className="h-10 w-40" />}>
            <AppNav />
          </Suspense>
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-mx-line">
        <div className="mx-auto grid max-w-[1280px] gap-8 px-5 py-12 md:grid-cols-[1.4fr_1fr_1fr] md:px-8">
          <div>
            <Link href="/" className="flex items-center gap-2.5">
              <Logo size={30} />
              <span className="font-grotesk text-[19px] font-medium tracking-[-0.02em]">Moneta</span>
            </Link>
            <p className="mt-4 max-w-[28rem] text-[13.5px] leading-relaxed text-mx-muted">
              Testnet only: agents run on Ethereum Sepolia and Hedera testnet with test tokens.
            </p>
          </div>
          <div className="text-[13.5px]">
            <p className="font-semibold text-mx-text">Use it</p>
            <ul className="mt-3 space-y-2 text-mx-muted">
              <li>
                <Link className="transition-colors hover:text-mx-text" href="/create">
                  Create an agent
                </Link>
              </li>
              <li>
                <Link className="transition-colors hover:text-mx-text" href="/agents">
                  Agents running now
                </Link>
              </li>
              <li>
                <a className="transition-colors hover:text-mx-text" href={`${API}/mcp`} target="_blank" rel="noreferrer">
                  MCP endpoint
                </a>
              </li>
            </ul>
          </div>
          <div className="text-[13.5px]">
            <p className="font-semibold text-mx-text">On chain</p>
            <ul className="mt-3 space-y-2 text-mx-muted">
              {CONTRACTS.map(([label, href]) => (
                <li key={label}>
                  <a className="transition-colors hover:text-mx-text" href={href} target="_blank" rel="noreferrer">
                    {label}
                  </a>
                </li>
              ))}
              <li>
                <a className="transition-colors hover:text-mx-text" href="https://sepolia.app.ens.domains/moneta.eth" target="_blank" rel="noreferrer">
                  moneta.eth on ENS
                </a>
              </li>
              <li>
                <a className="transition-colors hover:text-mx-text" href="https://github.com/sandragcarrillo/moneta" target="_blank" rel="noreferrer">
                  Source code
                </a>
              </li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
