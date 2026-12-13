import Link from "next/link";
import { FeedbackAction } from "@/components/pitwall-feedback";

export const historicalTools = [
  { href: "/race-control/historical", label: "Historical Race Control", description: "Open the earlier simulator interface and its saves." },
  { href: "/strategy-lab", label: "Strategy Lab", description: "Compare strategies in the historical simulator." },
  { href: "/analysis", label: "Post-Race Analysis", description: "Review classification and strategy in the historical simulator." },
  { href: "/replay", label: "Replay", description: "Open recordings and saves from the historical simulator." },
];

export function RaceTools({ className }: { className: string }) {
  return (
    <nav className={className} aria-label="Race tools">
      <Link href="/historical-tools" prefetch={false}>Historical Tools</Link>
      <FeedbackAction />
    </nav>
  );
}
