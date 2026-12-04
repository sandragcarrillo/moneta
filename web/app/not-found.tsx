import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-24 md:px-8">
      <h1 className="display text-[clamp(2.6rem,5vw,4rem)]">Nothing here.</h1>
      <p className="mt-4 text-ink-2">
        The page you asked for does not exist. <Link href="/agents" className="btn-line">See the agents</Link>
      </p>
    </div>
  );
}
