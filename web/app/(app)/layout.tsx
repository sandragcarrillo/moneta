import { Suspense } from "react";
import Link from "next/link";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import { AppNav, Logo, StatusPill } from "@/components/mx/shell";

const grotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["500", "700"] });
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], weight: ["400", "500", "600"] });
const jet = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["400", "500"] });

// The app (create an agent, watch it work): its own dark shell, replicated from the app mockup.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className={`mx ${grotesk.variable} ${inter.variable} ${jet.variable} flex flex-1 flex-col px-4 pb-10 pt-5 sm:px-7`}>
      <div className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-6">
        <header className="flex items-center justify-between gap-3">
          <Link href="/" className="flex shrink-0 items-center gap-2.5 sm:gap-3" aria-label="Moneta home">
            <Logo />
            <span className="font-grotesk text-[20px] font-medium tracking-[-0.02em] sm:text-[22px]">Moneta</span>
          </Link>
          <div className="flex items-center gap-2">
            {/* Both read the path, which is only known at request time. */}
            <Suspense fallback={<span className="h-10 w-28" />}>
              <StatusPill />
              <AppNav />
            </Suspense>
          </div>
        </header>
        <main id="main" className="flex flex-1 flex-col">
          {children}
        </main>
      </div>
    </div>
  );
}
