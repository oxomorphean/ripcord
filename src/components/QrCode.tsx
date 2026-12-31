import { useMemo } from "react";
import { qr } from "@/lib/qr";

export function QrCode({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const grid = qr(text);
    const path = grid
      .flatMap((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : "")))
      .join("");
    return { path, size: grid.length + 8 };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#14130f" shapeRendering="crispEdges" />
    </svg>
  );
}
