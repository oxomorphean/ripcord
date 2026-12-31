"use client";

import type { ReactNode } from "react";
import type { Span } from "@/lib/sentence";

/**
 * A plain text field whose understood words are coloured. The coloured copy sits exactly under the
 * real text and gives it its height, so typing, selecting and screen readers all work as in any
 * other field.
 */
export function SentenceInput({
  value,
  spans,
  label,
  room,
  locked,
  onChange,
  onFocus,
}: {
  value: string;
  spans: Span[];
  label: string;
  /** Text that is still to come, which the field keeps free space for. */
  room?: string;
  locked: boolean;
  onChange: (value: string) => void;
  onFocus?: () => void;
}) {
  const pieces: ReactNode[] = [];
  let at = 0;
  spans.forEach((span, i) => {
    if (span.start < at) return;
    pieces.push(value.slice(at, span.start));
    pieces.push(
      <mark key={i} data-kind={span.kind}>
        {value.slice(span.start, span.end)}
      </mark>,
    );
    at = span.end;
  });
  pieces.push(value.slice(at));

  return (
    <div className="sentence" data-locked={locked || undefined}>
      <div className="sentence-ink" aria-hidden="true">
        {pieces}
        {"\u200b"}
      </div>
      {room && (
        <div className="sentence-ink" data-room aria-hidden="true">
          {room}
        </div>
      )}
      <textarea
        value={value}
        rows={1}
        maxLength={400}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        enterKeyHint="done"
        aria-label={label}
        readOnly={locked}
        onFocus={onFocus}
        onChange={(event) => onChange(event.target.value.replace(/\n/g, " ").normalize("NFC"))}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}
