import type { Metadata } from "next";
import Link from "next/link";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { ConnectButton } from "@/components/connect";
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
    <html lang="en" className={`${bricolage.variable} ${geist.variable} ${geistMono.variable} antialiased`}>
      <body className="min-h-[100dvh] flex flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 btn-ink">
          Skip to content
        </a>
        <Providers>
          <header className="sticky top-0 z-30 border-b rule bg-[color-mix(in_oklab,var(--bone)_82%,transparent)] backdrop-blur-md">
            <div className="mx-auto flex h-16 max-w-[1240px] items-center justify-between gap-4 px-5 md:px-8">
              <Link href="/" className="flex items-center gap-2.5" aria-label="Moneta home">
                <Coin />
                <span className="display text-[22px] leading-none">Moneta</span>
              </Link>
              <nav className="flex items-center gap-1 text-[14px] md:gap-2">
                <Link href="/agents" className="rounded-lg px-3 py-2 text-ink-2 hover:text-ink">
                  Agents
                </Link>
                <Link href="/create" className="rounded-lg px-3 py-2 text-ink-2 hover:text-ink">
                  Create
                </Link>
                <ConnectButton className="ml-1 hidden sm:inline-flex" />
              </nav>
            </div>
          </header>
          <main id="main" className="flex-1">
            {children}
          </main>
          <footer className="border-t rule">
            <div className="mx-auto flex max-w-[1240px] flex-col gap-2 px-5 py-8 text-[13px] text-ink-3 md:flex-row md:items-center md:justify-between md:px-8">
              <p>Testnet only. Moneta runs on Ethereum Sepolia and Hedera testnet with test tokens.</p>
              <p className="flex gap-4">
                <a className="hover:text-ink" href="https://sepolia.app.ens.domains/moneta.eth" target="_blank" rel="noreferrer">
                  moneta.eth
                </a>
                <a className="hover:text-ink" href={`${process.env.NEXT_PUBLIC_MONETA_API ?? "http://localhost:8790"}/mcp`} target="_blank" rel="noreferrer">
                  MCP endpoint
                </a>
              </p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}

function Coin() {
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden>
      <circle cx="13" cy="13" r="12" fill="var(--verdigris)" />
      <circle cx="13" cy="13" r="9.2" fill="none" stroke="#f3efe6" strokeOpacity="0.55" strokeWidth="0.8" strokeDasharray="1.2 1.4" />
      <path d="M8.6 17.2V9.2l4.4 5 4.4-5v8" fill="none" stroke="#f3efe6" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
