import Link from "next/link";
import { MyAgents } from "@/components/my-agents";
import { AllAgents } from "@/components/live";

export const metadata = { title: "Agents · Moneta" };

export default function AgentsPage() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-14 md:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="display text-[clamp(2.6rem,5vw,4rem)]">Agents</h1>
        <Link href="/create" className="btn-ink">
          Create an agent
        </Link>
      </div>
      <MyAgents />
      <h2 className="display mb-5 mt-14 text-[28px]">Every agent Moneta runs</h2>
      <AllAgents />
    </div>
  );
}
