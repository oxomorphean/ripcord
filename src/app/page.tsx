import { Ripcord } from "@/components/Ripcord";
import { readLocale } from "@/lib/server/locale";

export default async function Page() {
  return <Ripcord initialLocale={await readLocale()} />;
}
