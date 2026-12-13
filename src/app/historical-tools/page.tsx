import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { BrandLockup } from "@/components/brand-credit";
import { historicalTools } from "../race-control/race-tools";

export default function HistoricalToolsPage() {
  return (
    <main className="min-h-svh bg-[#0d110e] px-5 py-8 text-[#eeefe2] sm:px-10">
      <div className="mx-auto max-w-4xl">
        <BrandLockup>
          <Link href="/" className="wordmark" aria-label="PITWALL home">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            PITWALL
          </Link>
        </BrandLockup>
        <h1 className="mt-12 text-4xl font-black sm:text-5xl">Historical Tools</h1>
        <p className="mt-3 max-w-xl text-[#bec9b9]">
          These tools use the earlier PITWALL simulator and its archives.
          For a current race, open results and replay in Race Control.
        </p>
        <nav aria-label="Historical tools" className="mt-7 grid gap-3 sm:grid-cols-2">
          {historicalTools.map(tool => (
            <Link key={tool.href} href={tool.href} className="rounded-md border border-[#455343] bg-[#19221b] p-4 hover:border-[#c6f447]">
              <span className="flex items-center justify-between gap-2 font-bold">
                {tool.label} <ArrowUpRight aria-hidden="true" size={16} />
              </span>
              <span className="mt-2 block text-sm text-[#bec9b9]">{tool.description}</span>
            </Link>
          ))}
        </nav>
        <Link href="/race-control" className="mt-8 inline-block font-semibold text-[#c6f447] underline underline-offset-4">
          Open current Race Control
        </Link>
      </div>
    </main>
  );
}
