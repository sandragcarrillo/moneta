import type { Metadata } from "next";
import Link from "next/link";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { ConnectButton } from "@/components/connect";
import { ThemeToggle, themeScript } from "@/components/theme";
import { API } from "@/lib/api";
import "./globals.css";

const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], axes: ["wdth"] });
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Moneta: investor agents that answer to a committee",
  description:
    "Answer five questions and Moneta builds an investor agent: a vault on Uniswap v4, a team of AI advisors paid per use, an ENS name and on-chain limits only you can change.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${bricolage.variable} ${geist.variable} ${geistMono.variable} antialiased`} suppressHydrationWarning>
      <head>
        {/* Inline on purpose: it has to run before first paint. React logs a dev-only notice about it; the server-rendered copy is the one that runs. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-[100dvh] flex-col">
        <a href="#main" className="btn-ink sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50">
          Skip to content
        </a>
        <Providers>
          <header className="sticky top-0 z-30 border-b rule bg-[color-mix(in_oklab,var(--bone)_78%,transparent)] backdrop-blur-xl">
            <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-4 px-5 md:px-8">
              <Link href="/" className="group flex items-center gap-2.5" aria-label="Moneta home">
                <Coin />
                <span className="display text-[23px] leading-none">Moneta</span>
              </Link>
              <nav className="flex items-center gap-0.5 text-[14px] md:gap-1">
                <Link href="/agents" className="rounded-full px-3.5 py-2 text-ink-2 transition-colors hover:bg-wash hover:text-ink">
                  Agents
                </Link>
                <Link href="/create" className="rounded-full px-3.5 py-2 text-ink-2 transition-colors hover:bg-wash hover:text-ink">
                  Create
                </Link>
                <ThemeToggle />
                <ConnectButton className="ml-1 hidden sm:inline-flex" />
              </nav>
            </div>
          </header>
          <main id="main" className="flex-1">
            {children}
          </main>
          <footer className="border-t rule">
            <div className="mx-auto grid max-w-[1280px] gap-8 px-5 py-12 md:grid-cols-[1.4fr_1fr_1fr] md:px-8">
              <div>
                <Link href="/" className="flex items-center gap-2.5">
                  <Coin />
                  <span className="display text-[22px] leading-none">Moneta</span>
                </Link>
                <p className="mt-4 max-w-[28rem] text-[13.5px] leading-relaxed text-ink-3">
                  Named after Juno Moneta, whose temple in Rome housed the mint. Testnet only: agents run on Ethereum Sepolia and Hedera testnet with test tokens.
                </p>
              </div>
              <div className="text-[13.5px]">
                <p className="label">Use it</p>
                <ul className="mt-3 space-y-2 text-ink-2">
                  <li>
                    <Link className="hover:text-ink" href="/create">
                      Create an agent
                    </Link>
                  </li>
                  <li>
                    <Link className="hover:text-ink" href="/agents">
                      Agents running now
                    </Link>
                  </li>
                  <li>
                    <a className="hover:text-ink" href={`${API}/mcp`} target="_blank" rel="noreferrer">
                      MCP endpoint
                    </a>
                  </li>
                </ul>
              </div>
              <div className="text-[13.5px]">
                <p className="label">On chain</p>
                <ul className="mt-3 space-y-2 text-ink-2">
                  <li>
                    <a className="hover:text-ink" href="https://sepolia.app.ens.domains/moneta.eth" target="_blank" rel="noreferrer">
                      moneta.eth on ENS
                    </a>
                  </li>
                  <li>
                    <a className="hover:text-ink" href="https://github.com/sandragcarrillo/moneta" target="_blank" rel="noreferrer">
                      Source code
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}

function Coin() {
  return (
    <svg width="28" height="28" viewBox="0 0 26 26" aria-hidden className="transition-transform duration-300 group-hover:rotate-[20deg]">
      <circle cx="13" cy="13" r="12.4" fill="var(--verdigris)" />
      <circle cx="13" cy="13" r="10.6" fill="none" stroke="var(--on-accent)" strokeOpacity="0.5" strokeWidth="0.7" strokeDasharray="0.9 1.1" />
      <path d="M8.6 17.2V9.2l4.4 5 4.4-5v8" fill="none" stroke="var(--on-accent)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
