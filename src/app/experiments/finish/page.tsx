import { notFound } from "next/navigation";
import { FinishPreview } from "./preview";

export default function FinishPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <FinishPreview />;
}
