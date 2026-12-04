"use client";
import Link from "next/link";
import { useConnection } from "wagmi";
import { AgentTable, useAgents } from "./live";

export function MyAgents() {
  const { address } = useConnection();
  const { data } = useAgents(address);
  if (!address) return null;
  return (
    <section className="mt-10">
      <h2 className="display mb-5 text-[28px]">Yours</h2>
      <AgentTable
        agents={data}
        empty={
          <div className="panel flex flex-wrap items-center justify-between gap-4 p-6">
            <p className="text-ink-2">This wallet owns no agent yet.</p>
            <Link href="/create" className="btn-accent">
              Create your first
            </Link>
          </div>
        }
      />
    </section>
  );
}
