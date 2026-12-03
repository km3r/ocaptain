/**
 * The MCP adapter, driven by a real MCP client over an in-memory transport:
 * parity with the registry (DESIGN §11.7), annotations, scopes, privacy, and
 * the preview → confirm and idempotency paths as an agent sees them.
 */
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type CallToolResult } from "@modelcontextprotocol/server";
import { beforeEach, describe, expect, it } from "vitest";
import { allCommands, annotationsFor, type CommandContext } from "@/core/commands";
import { setup } from "@/core/commands/testing";
import { buildMcpServer } from "./server";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});

async function connect(ctx: CommandContext) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildMcpServer(ctx).connect(serverSide);
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

const text = (r: CallToolResult) =>
  r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n") + JSON.stringify(r.structuredContent ?? {});

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  return (await client.callTool({ name, arguments: args })) as CallToolResult;
}

const done = (r: CallToolResult) => {
  expect(r.isError, text(r)).toBeFalsy();
  return r.structuredContent as { status: "done"; result: unknown; summary?: string; replayed?: boolean };
};

describe("tool list", () => {
  it("is exactly the command registry, with annotations and scope", async () => {
    const client = await connect(t.agent(["read"]));
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(
      allCommands()
        .map((c) => c.name)
        .sort(),
    );
    for (const cmd of allCommands()) {
      const tool = tools.find((x) => x.name === cmd.name);
      expect(tool?.annotations).toEqual(annotationsFor(cmd));
      expect(tool?.description).toContain(`Scope: ${cmd.scope}.`);
      expect(tool?.inputSchema.type).toBe("object");
    }
  });

  it("advertises idempotencyKey on writes and confirmToken on consequential tools only", async () => {
    const client = await connect(t.agent(["read"]));
    const { tools } = await client.listTools();
    const props = (name: string) => Object.keys(tools.find((x) => x.name === name)?.inputSchema.properties ?? {});
    expect(props("get_event")).not.toContain("idempotencyKey");
    expect(props("set_rsvps")).toContain("idempotencyKey");
    expect(props("set_rsvps")).not.toContain("confirmToken");
    expect(props("cancel_event")).toEqual(expect.arrayContaining(["eventId", "confirmToken", "idempotencyKey"]));
  });

  it("ships instructions and the weekly_plan prompt", async () => {
    const client = await connect(t.agent(["read"]));
    expect(client.getInstructions()).toContain("get_attention");
    const prompt = await client.getPrompt({ name: "weekly_plan" });
    expect(JSON.stringify(prompt.messages)).toContain("draft_chat_update");
  });
});

describe("player links over MCP", () => {
  it("an admin agent previews, confirms and reads a link; player-only tools stay hidden", async () => {
    const client = await connect(t.agent(["read", "rsvp", "schedule", "admin"]));
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name)).not.toContain("set_my_rsvp");
    const preview = (await call(client, "issue_player_link", { person: "Omar" })).structuredContent as {
      status: string;
      summary: string;
      confirmToken: string;
    };
    expect(preview).toMatchObject({ status: "preview", summary: "Create a player link for Omar." });
    done(await call(client, "issue_player_link", { person: "Omar", confirmToken: preview.confirmToken }));
    const r = done(await call(client, "get_player_link", { person: "Omar" }));
    expect(JSON.stringify(r.result)).toMatch(/\/p\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}/);
    const view = done(await call(client, "get_player_view", { person: "Omar" }));
    expect(view.result).toMatchObject({ person: { name: "Omar" } });
  });
});

describe("calls", () => {
  it("reads return structured results", async () => {
    const client = await connect(t.agent(["read"]));
    const r = done(await call(client, "get_event", { eventId: t.seeded.thursdayId }));
    expect(r.result).toMatchObject({ id: t.seeded.thursdayId, title: "Week 4 vs Net Results" });
  });

  it("input errors come from execute(), in the same words as the UI", async () => {
    const client = await connect(t.agent(["read"]));
    const r = await call(client, "get_event", {});
    expect(r.isError).toBe(true);
    expect(r.structuredContent).toMatchObject({ error: { code: "invalid_input" } });
  });

  it("refuses a tool outside the grant, saying which scope it needs", async () => {
    const client = await connect(t.agent(["read"]));
    const r = await call(client, "set_rsvps", {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Ren", status: "in" }],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('"rsvp" scope');
    expect(await t.activityRows()).toHaveLength(0);
  });

  it("logs writes as the agent, and replays an idempotent retry", async () => {
    const client = await connect(t.agent(["read", "rsvp"]));
    const args = {
      eventId: t.seeded.thursdayId,
      rsvps: [{ person: "Ren", status: "in" }],
      idempotencyKey: "k1",
    };
    const first = done(await call(client, "set_rsvps", args));
    expect(first.summary).toContain("Ren in");
    const again = done(await call(client, "set_rsvps", args));
    expect(again.replayed).toBe(true);
    const rows = await t.activityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorKind: "agent", clientName: "Claude", actorUserId: "user-maya" });
  });

  it("previews a consequential tool, then applies it with the token", async () => {
    const client = await connect(t.agent(["read", "schedule"]));
    const preview = await call(client, "cancel_event", { eventId: t.seeded.thursdayId });
    expect(preview.isError).toBeFalsy();
    const p = preview.structuredContent as { status: string; confirmToken: string };
    expect(p.status).toBe("preview");
    expect(text(preview)).toContain("nothing has changed yet");
    expect(await t.activityRows()).toHaveLength(0);

    const tampered = await call(client, "cancel_event", {
      eventId: t.seeded.thursdayId,
      reason: "rain",
      confirmToken: p.confirmToken,
    });
    expect(tampered.structuredContent).toMatchObject({ error: { code: "confirm_invalid" } });

    const applied = done(
      await call(client, "cancel_event", { eventId: t.seeded.thursdayId, confirmToken: p.confirmToken }),
    );
    expect(applied.summary).toContain("Cancelled");
  });
});

describe("privacy", () => {
  it("no read tool shows lineup categories, or contact details without admin", async () => {
    const client = await connect(t.agent(["read"]));
    const reads: [string, Record<string, unknown>][] = [
      ["get_attention", {}],
      ["list_events", {}],
      ["get_event", { eventId: t.seeded.thursdayId }],
      ["list_people", { includeArchived: true }],
      ["get_person", { person: "Maya" }],
      ["list_series", {}],
      ["draft_chat_update", { eventId: t.seeded.thursdayId }],
    ];
    for (const [name, args] of reads) {
      const out = text(await call(client, name, args));
      expect(out, name).not.toMatch(/lineupCategory|"phone"|"paymentHandle"/);
    }
  });
});
