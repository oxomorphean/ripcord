"use client";

import { useState, type ReactNode } from "react";
import type { Words } from "@/lib/words";

/** Something went wrong, said aloud by screen readers too. */
export function Problem({ children }: { children: ReactNode }) {
  return (
    children && (
      <p className="error" role="alert">
        {children}
      </p>
    )
  );
}

/** Copies `text`, and says so once it is really there. */
export function Copy({
  text,
  name,
  words,
  look = "link",
}: {
  text: string;
  name: string;
  words: Words;
  look?: "link" | "quiet";
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={look}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        )
      }
    >
      {copied ? words.copied : name}
    </button>
  );
}
