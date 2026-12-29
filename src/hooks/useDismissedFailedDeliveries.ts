import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DomainOverview } from "@/hooks/useAutomatedDomainOverview";

const LS_KEY = "siemwp_dismissed_failed_deliveries";
const QUERY_KEY = ["dismissed-failed-deliveries"] as const;

function readFromStorage(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeToStorage(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LS_KEY, JSON.stringify(ids));
  } catch {
    /* localStorage full or disabled — degrade silently */
  }
}

export function useDismissedFailedDeliveries() {
  const queryClient = useQueryClient();

  const { data = [] } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: readFromStorage,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const dismissedIds = useMemo(() => new Set<string>(data), [data]);

  const dismiss = (deliveryId: string) => {
    if (dismissedIds.has(deliveryId)) return;
    const next = Array.from(new Set([...data, deliveryId]));
    writeToStorage(next);
    queryClient.setQueryData(QUERY_KEY, next);
  };

  return { dismissedIds, dismiss };
}

export function countActiveFailedDeliveries(
  overviews: DomainOverview[],
  dismissedIds: Set<string>
): number {
  let n = 0;
  for (const d of overviews) {
    // Dominios con todas sus automatizaciones en pausa no van a reenviar:
    // su último fallo no debe mantener vivo el aviso del tab.
    if (!d.hasActiveAutomation) continue;
    const last = d.lastSend;
    if (!last) continue;
    if ((last.send_status || "").toLowerCase() !== "failed") continue;
    if (dismissedIds.has(last.id)) continue;
    n += 1;
  }
  return n;
}
