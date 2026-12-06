import type { Metadata } from "next";
import { Bricolage_Grotesque, Geist, Geist_Mono } from "next/font/google";
import { Providers } from "@/components/providers";
import { themeScript } from "@/components/theme";
import { SITE } from "@/lib/site";
import "./globals.css";

const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"], axes: ["wdth"] });
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

const DESCRIPTION =
  "Answer five questions and Moneta builds an investor agent: a vault on Uniswap v4, a team of AI advisors paid per use, an ENS name and on-chain limits only you can change.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "Moneta: your own AI investment team", template: "%s · Moneta" },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { type: "website", siteName: "Moneta", title: "Moneta: your own AI investment team", description: DESCRIPTION, url: "/" },
  twitter: { card: "summary_large_image", title: "Moneta: your own AI investment team", description: DESCRIPTION },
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
          {children}
        </Providers>
      </body>
    </html>
  );
}
