import { cookies, headers } from "next/headers";
import type { Locale } from "../words";

export async function readLocale(): Promise<Locale> {
  const chosen = (await cookies()).get("locale")?.value;
  if (chosen === "en" || chosen === "vi") return chosen;
  return (await headers()).get("accept-language")?.toLowerCase().startsWith("vi") ? "vi" : "en";
}
