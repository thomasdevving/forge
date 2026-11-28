/**
 * Path routing for the public gateway (gateway.ts), kept pure so it can be unit tested.
 *
 * The Architect service is exposed through an allowlist, not a blocklist: its paid endpoint
 * (POST /hedge) must only be reachable through /x402/hedge. Matching the raw path against a blocklist
 * is bypassable, because the upstream router decodes percent-escapes and dot segments
 * (`/agent/%68edge` and `/agent/./hedge` both reach /hedge), so only paths made of plain ID
 * characters that match a known route are forwarded.
 */
export const ROUTES: Record<string, number> = { rpc: 8890, indexer: 8787, tx: 8788, compiler: 8000, control: 8791, agent: 8792 };

const ID = "[A-Za-z0-9_-]+";
/** Every Architect route the Studio uses. Anything else under /agent is refused. */
const AGENT_ALLOWED = new RegExp(`^/(health|sessions(/${ID}/(messages|constructions/${ID}|prepared/${ID}))?)$`);

export function route(url = "/"): { port: number; path: string } | null {
  const m = /^\/([a-z]+)(\/.*)?$/.exec(url.split("?")[0]!);
  const port = m ? ROUTES[m[1]!] : undefined;
  if (!port) return null;
  const rest = url.slice(m![1]!.length + 1);
  const path = rest.startsWith("/") ? rest : `/${rest}`;
  if (m![1] === "agent" && !AGENT_ALLOWED.test(path.split("?")[0]!)) return null;
  return { port, path };
}
