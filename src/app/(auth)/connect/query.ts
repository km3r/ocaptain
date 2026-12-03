/** The page's own (signed) query string, as the OAuth provider expects it back in `oauth_query`. */
export function toQuery(sp: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp))
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  return q.toString();
}

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
