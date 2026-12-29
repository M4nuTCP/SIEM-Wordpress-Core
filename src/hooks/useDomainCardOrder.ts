import { useQuery, useQueryClient } from "@tanstack/react-query";

const LS_KEY = "siemwp_domain_card_order";
const QUERY_KEY = ["domain-card-order"] as const;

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

export function useDomainCardOrder() {
  const queryClient = useQueryClient();

  const { data = [] } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: readFromStorage,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const move = (fromId: string, toId: string, allIds: string[]) => {
    if (fromId === toId) return;

    // Build a baseline order: existing saved order + any new ids appended at the end.
    const baseline: string[] = [];
    const seen = new Set<string>();
    for (const id of data) {
      if (allIds.includes(id) && !seen.has(id)) {
        baseline.push(id);
        seen.add(id);
      }
    }
    for (const id of allIds) {
      if (!seen.has(id)) {
        baseline.push(id);
        seen.add(id);
      }
    }

    const fromIdx = baseline.indexOf(fromId);
    const toIdx = baseline.indexOf(toId);
    if (fromIdx === -1 || toIdx === -1) return;

    const next = [...baseline];
    next.splice(fromIdx, 1);
    const insertAt = next.indexOf(toId);
    next.splice(insertAt, 0, fromId);

    writeToStorage(next);
    queryClient.setQueryData(QUERY_KEY, next);
  };

  return { order: data, move };
}

export function applyDomainOrder<T extends { site_id: string }>(items: T[], order: string[]): T[] {
  if (order.length === 0) return items;
  const byId = new Map(items.map((it) => [it.site_id, it]));
  const seen = new Set<string>();
  const ordered: T[] = [];
  for (const id of order) {
    const it = byId.get(id);
    if (it && !seen.has(id)) {
      ordered.push(it);
      seen.add(id);
    }
  }
  for (const it of items) {
    if (!seen.has(it.site_id)) ordered.push(it);
  }
  return ordered;
}
