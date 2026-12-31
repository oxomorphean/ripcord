import "@fontsource-variable/inter/index.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { readLocale } from "@/lib/server/locale";
import "./globals.css";

const description = "A private stop-loss for ZEC that lands in dollars on BNB Chain.";
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = process.env.RIPCORD_ORIGIN || (host ? `https://${host}` : "http://127.0.0.1:3601");
export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: "Ripcord",
  description,
  openGraph: { title: "Ripcord", description, type: "website" },
  twitter: { card: "summary_large_image" },
};
export const viewport: Viewport = { themeColor: "#ffffff", colorScheme: "light" };

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={await readLocale()}>
      <body>{children}</body>
    </html>
  );
}
