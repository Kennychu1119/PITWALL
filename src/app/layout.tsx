import type { Metadata } from "next";
import { headers } from "next/headers";
import { RaceProvider } from "@/components/race-provider";
import "./globals.css";
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const title = "PITWALL — Think Like a Race Engineer";
  const description = "A deterministic motorsport strategy command center built for race decisions.";
  const metadataBase = new URL("https://pitwall.kennyos.com");
  const image = { url: "/landing/chassis-1536.webp", width: 1536, height: 1024, alt: "PITWALL acid-lime and carbon concept race car" };
  const indexable = process.env.PITWALL_INDEXABLE_BUILD === "1" &&
    (await headers()).get("host") === metadataBase.host;
  return {
    metadataBase,
    title,
    description,
    openGraph: { type: "website", siteName: "PITWALL", url: "/", title, description, images: [image] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
    robots: { index: indexable, follow: indexable },
  };
}
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <RaceProvider>{children}</RaceProvider>
      </body>
    </html>
  );
}
