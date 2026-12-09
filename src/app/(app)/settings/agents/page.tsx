import { and, desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { Suspense } from "react";
import { revokeAgentGrantAction, revokeAgentTokenAction } from "@/app/agent-actions";
import { CrewScope } from "@/app/_ui/CrewScope";
import { CopyText } from "@/app/_ui/CopyText";
import { timeAgo } from "@/app/_ui/time";
import { btn, Card, Empty, PageHeader, SectionTitle, Skeleton } from "@/app/_ui/ui";
import { listAgentTokens } from "@/core/agent-tokens";
import { SCOPES } from "@/core/commands";
import { db } from "@/db/client";
import * as s from "@/db/schema";
import { MCP_RESOURCE } from "@/lib/auth";
import { requireCrew } from "@/lib/session";
import { TokenForm } from "./TokenForm";

export const metadata: Metadata = { title: "Agents" };

export default function Agents() {
  return (
    <>
      <PageHeader title="Agents" back={{ href: "/settings/advanced", label: "Advanced" }} />
      <Suspense fallback={<Skeleton rows={3} />}>
        <AgentsContent />
      </Suspense>
    </>
  );
}

const scopeList = (raw: string | null) => {
  let xs: unknown = [];
  try {
    xs = JSON.parse(raw ?? "[]");
  } catch {
    // stored by the auth library; treat anything unreadable as no scopes
  }
  return SCOPES.filter((sc) => Array.isArray(xs) && xs.includes(sc));
};

async function AgentsContent() {
  const session = await requireCrew();
  const { user, crew } = session;
  const now = new Date().toISOString();
  const [grants, tokens] = await Promise.all([
    db()
      .select({
        clientId: s.oauthConsent.clientId,
        scopes: s.oauthConsent.scopes,
        at: s.oauthConsent.updatedAt,
        name: s.oauthClient.name,
      })
      .from(s.oauthConsent)
      .innerJoin(s.oauthClient, eq(s.oauthClient.clientId, s.oauthConsent.clientId))
      .where(and(eq(s.oauthConsent.userId, user.id), eq(s.oauthConsent.referenceId, crew.crewId)))
      .orderBy(desc(s.oauthConsent.updatedAt)),
    listAgentTokens(db(), crew.crewId, user.id),
  ]);

  return (
    <CrewScope session={session} tag="below">
      <div className="flex flex-col gap-4 px-4">
        <Card className="flex flex-col gap-3 text-sm">
          <SectionTitle>Connect an agent</SectionTitle>
          <p className="text-ink-2">
            Agents like Claude can run {crew.name} for you: check who&apos;s coming, chase RSVPs, set up events and
            draft chat updates. They use the same rules as this app, everything they change shows in Activity with Undo,
            and cancelling asks you first. Add this server URL as a custom connector (MCP) in your agent:
          </p>
          <CopyText text={MCP_RESOURCE} label="MCP server URL" copyLabel="Copy URL" />
          <p className="text-ink-2">
            Your agent will open ocaptain to sign in, pick a crew and choose what it may do. For agents set up with a
            header instead, create a token below.
          </p>
        </Card>

        <Card aria-labelledby="connected" className="flex flex-col gap-2">
          <SectionTitle id="connected">Connected</SectionTitle>
          {grants.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {grants.map((g) => (
                <li key={g.clientId} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold">{g.name?.trim() || "Agent"}</span>
                    <span className="text-muted">
                      {scopeList(g.scopes).join(", ")}
                      {g.at ? ` · ${timeAgo(g.at.toISOString(), now)}` : ""}
                    </span>
                  </span>
                  <form action={revokeAgentGrantAction}>
                    <input type="hidden" name="clientId" value={g.clientId} />
                    <button className={btn.warn}>Disconnect</button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No agents connected to {crew.name} yet.</Empty>
          )}
        </Card>

        <Card aria-labelledby="tokens" className="flex flex-col gap-3">
          <SectionTitle id="tokens" aside="For header-based setups">
            Tokens
          </SectionTitle>
          {tokens.length > 0 && (
            <ul className="flex flex-col divide-y divide-line">
              {tokens.map((tk) => (
                <li key={tk.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 flex-col">
                    <span className="font-semibold">
                      {tk.name} <span className="font-mono font-normal text-muted">{tk.hint}</span>
                    </span>
                    <span className="text-muted">
                      {tk.scopes.join(", ")} · {tk.lastUsedAt ? `used ${timeAgo(tk.lastUsedAt, now)}` : `never used`}
                    </span>
                  </span>
                  <form action={revokeAgentTokenAction}>
                    <input type="hidden" name="tokenId" value={tk.id} />
                    <button className={btn.warn}>Revoke</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
          <TokenForm mcpUrl={MCP_RESOURCE} />
        </Card>
      </div>
    </CrewScope>
  );
}
