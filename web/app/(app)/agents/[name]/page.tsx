import { Suspense } from "react";
import { AgentLive } from "@/components/mx/agent-live";

// Params resolve inside Suspense: with Cache Components the shell renders before the name is known.
export default function AgentPage({ params }: PageProps<"/agents/[name]">) {
  return (
    <Suspense fallback={null}>
      {params.then(({ name }) => (
        <AgentLive name={decodeURIComponent(name)} />
      ))}
    </Suspense>
  );
}
