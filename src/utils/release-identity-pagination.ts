import { equivalentIPTargetRecords, normalizeIPTarget } from './ipTarget.ts';

export function assertIdentityPostcondition(
  rows: Array<{ id: string; ip_address: unknown; expires_at?: string | null }>,
  ip: string,
  expiry: string | null | false,
): void {
  const matches = equivalentIPTargetRecords(rows, ip);
  if (expiry === false) {
    if (matches.length) throw new Error('Unblock postcondition failed');
    return;
  }
  const block = matches[0];
  if (matches.length !== 1 || normalizeIPTarget(block.ip_address) !== normalizeIPTarget(ip) ||
    (expiry === null ? block.expires_at !== null :
      !block.expires_at || Date.parse(block.expires_at) !== Date.parse(expiry))) {
    throw new Error('Block identity/expiry postcondition failed');
  }
}

/** Keyset scans never infer completion from the requested page size: PostgREST
 * may enforce a smaller server cap. ID is unique, immutable and ordered by DB.
 * Collect before mutating the scanned set; offset scans can skip removed rows.
 */
interface IdentityPageQuery<T> extends PromiseLike<{ data: T[] | null; error: unknown }> {
  order(column: string, options: { ascending: boolean }): IdentityPageQuery<T>;
  gt(column: string, value: string): IdentityPageQuery<T>;
  limit(size: number): IdentityPageQuery<T>;
}
export async function readAllIdentityRows<T extends { id: string }>(
  createQuery: () => IdentityPageQuery<T>,
): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (;;) {
    let query = createQuery().order('id', { ascending: true }).limit(500);
    if (cursor !== undefined) query = query.gt('id', cursor);
    const { data, error } = await query;
    if (error) throw error;
    if (!data) throw new Error('Missing identity query result');
    if (data.length === 0) return rows;
    const next = data[data.length - 1].id;
    if (!next || (cursor !== undefined && next <= cursor)) {
      throw new Error('Identity pagination did not advance');
    }
    rows.push(...data);
    cursor = next;
  }
}

export async function readIdentityRowsByIds<T extends { id: string }>(
  ids: string[], createQuery: (ids: string[]) => IdentityPageQuery<T>,
): Promise<T[]> {
  const result: T[] = [];
  const unique = [...new Set(ids)];
  for (let offset = 0; offset < unique.length; offset += 100) {
    const batch = unique.slice(offset, offset + 100);
    result.push(...await readAllIdentityRows(() => createQuery(batch)));
  }
  return result;
}

/** Bound IN predicates as well as reads (large alias sets exceed URL limits). */
export async function mutateIdentityIds(
  ids: string[],
  mutate: (ids: string[]) => PromiseLike<{ error: unknown }>,
): Promise<void> {
  for (let offset = 0; offset < ids.length; offset += 100) {
    const { error } = await mutate(ids.slice(offset, offset + 100));
    if (error) throw error;
  }
}
