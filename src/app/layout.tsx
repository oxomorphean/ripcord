import "@fontsource-variable/inter/index.css";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { readLocale } from "@/lib/server/locale";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ripcord",
  description: "A private stop-loss for ZEC that lands in dollars on BNB Chain.",
};
export const viewport: Viewport = { themeColor: "#ffffff", colorScheme: "light" };

export default async function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={await readLocale()}>
      <body>{children}</body>
    </html>
  );
}
