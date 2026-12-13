import Link from "next/link";
import { Shell } from "@/components/shell";
import { RaceControl } from "@/components/race-control";

export default function HistoricalRacePage() {
  return (
    <Shell>
      <p className="mb-4 rounded-md border border-[#3d4d3e] bg-[#19221b] px-4 py-3 text-sm leading-relaxed text-[#c3cdbf]">
        <strong className="text-[#eeefe2]">Legacy simulator interface.</strong>{" "}
        Use this version to revisit historical races and open older saves.{" "}
        <Link
          className="font-semibold text-[#c6f447] underline underline-offset-4"
          href="/race-control"
        >
          Open current Race Control
        </Link>
      </p>
      <RaceControl />
    </Shell>
  );
}
