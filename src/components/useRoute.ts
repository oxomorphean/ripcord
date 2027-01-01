import { useEffect, useState } from "react";
import { api, LEAST_QUOTE, roundSize, USUAL, type RouteQuote } from "@/lib/client";
import type { Dollar } from "@/lib/plan";
import { Refusal } from "@/lib/refusal";

/** What selling this much costs and how long it takes. Asked for a round size, never the real one. */
export function useRoute(selling: number, into: Dollar) {
  const [route, setRoute] = useState<RouteQuote | { refused: number } | null>(null);
  useEffect(() => {
    if (!selling) return;
    let gone = false;
    const timer = setTimeout(() => {
      // Far under what the route takes, so there is nothing to ask.
      if (roundSize(selling) < LEAST_QUOTE) return setRoute({ refused: selling });
      void api
        .quote(selling, into)
        .then((quote) => !gone && setRoute(quote))
        .catch((problem) => {
          if (!gone && problem instanceof Refusal && problem.code === "route_refused")
            setRoute({ refused: selling });
        });
    }, 600);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [selling, into]);

  const quote = route && "cost" in route ? route : null;
  return {
    cost: quote?.cost ?? USUAL.cost,
    seconds: quote?.seconds ?? null,
    /** NEAR said no to a sale of this size. */
    refused: route !== null && "refused" in route && route.refused === selling,
  };
}
