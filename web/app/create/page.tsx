import { CreateFlow } from "@/components/create-flow";

export const metadata = { title: "Create an agent · Moneta" };

export default function CreatePage() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-12 md:px-8 md:py-16">
      <CreateFlow />
    </div>
  );
}
