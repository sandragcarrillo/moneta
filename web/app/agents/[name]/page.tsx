import { Suspense } from "react";
import { Dashboard } from "@/components/dashboard";
import { ActaSkeleton } from "@/components/acta";

export default function AgentPage({ params }: PageProps<"/agents/[name]">) {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-12 md:px-8">
      <Suspense fallback={<ActaSkeleton />}>
        {params.then(({ name }) => (
          <Dashboard name={decodeURIComponent(name)} />
        ))}
      </Suspense>
    </div>
  );
}
