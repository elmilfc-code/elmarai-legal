// Commander: a Telegram bot backed by a Claude managed agent.
// - Any message you send goes to the Commander agent, which can help with the
//   Elmarai project and work in its GitHub repository.
// - "call me" makes Bland AI phone you straight away.
// - When a call ends, Bland sends the transcript here; Commander files it and
//   sends you a summary.

import Anthropic from "@anthropic-ai/sdk";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startCall, type FinishedCall } from "./bland.ts";
import { createCommander } from "./setup.ts";

// ---------- configuration ----------

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing variable ${name}. See commander/README.md.`);
    process.exit(1);
  }
  return value;
}

const TELEGRAM_TOKEN = need("TELEGRAM_BOT_TOKEN");
const OWNER_CHAT_ID = Number(need("TELEGRAM_OWNER_ID"));
const BLAND_API_KEY = need("BLAND_API_KEY");
const OWNER_PHONE = need("OWNER_PHONE");
need("ANTHROPIC_API_KEY");
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPO_URL = process.env.GITHUB_REPO_URL || "https://github.com/elmilfc-code/elmarai-legal";
const PUBLIC_URL = process.env.PUBLIC_URL?.replace(/\/$/, "");
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || "./data";

const webhookUrl = PUBLIC_URL && WEBHOOK_SECRET ? `${PUBLIC_URL}/bland/${WEBHOOK_SECRET}` : undefined;
if (!webhookUrl) {
  console.warn("PUBLIC_URL or WEBHOOK_SECRET not set: calls work, but transcripts won't come back to Commander.");
}

const client = new Anthropic();
const sessions = client.withOptions({ maxRetries: 10 }).beta.sessions;

// ---------- small persistent state ----------

mkdirSync(DATA_DIR, { recursive: true });
const STATE_FILE = join(DATA_DIR, "state.json");
const LAST_CALL_FILE = join(DATA_DIR, "last-call.json");

type State = { sessionId?: string; telegramOffset?: number; agentId?: string; environmentId?: string };
let state: State = readJson<State>(STATE_FILE) ?? {};
function saveState() {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}
// The agent is created on first start and its IDs kept in state, unless you
// set COMMANDER_AGENT_ID / COMMANDER_ENVIRONMENT_ID yourself.
if (process.env.COMMANDER_AGENT_ID) state.agentId = process.env.COMMANDER_AGENT_ID;
if (process.env.COMMANDER_ENVIRONMENT_ID) state.environmentId = process.env.COMMANDER_ENVIRONMENT_ID;
if (!state.agentId || !state.environmentId) {
  const ids = await createCommander(client, { agentId: state.agentId, environmentId: state.environmentId });
  state.agentId = ids.agentId;
  state.environmentId = ids.environmentId;
  saveState();
  console.log(`Created Commander agent ${ids.agentId} in environment ${ids.environmentId}`);
}
const AGENT_ID = state.agentId;
const ENVIRONMENT_ID = state.environmentId;

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

// ---------- Telegram ----------

async function telegram(method: string, payload: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json()) as { ok: boolean; result?: unknown; description?: string };
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description}`);
  return data.result;
}

async function tell(text: string) {
  // Telegram messages hold at most 4096 characters.
  for (let i = 0; i < text.length; i += 4000) {
    await telegram("sendMessage", { chat_id: OWNER_CHAT_ID, text: text.slice(i, i + 4000) }).catch((e) =>
      console.error(e),
    );
  }
}

// Approvals: when Commander wants to run something the server won't clear on
// its own, you get a yes/no question in Telegram.
const approvals: Array<(yes: boolean) => void> = [];

async function askOwner(question: string): Promise<boolean> {
  await tell(`${question}\n\nReply "yes" or "no".`);
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      const i = approvals.indexOf(answer);
      if (i >= 0) approvals.splice(i, 1);
      resolve(false);
    }, 30 * 60_000);
    const answer = (yes: boolean) => {
      clearTimeout(timer);
      resolve(yes);
    };
    approvals.push(answer);
  });
}

const HELP = `I'm Commander.
- Talk to me about Elmarai: plans, questions, code changes.
- "call me": I phone you now for a check-in of up to 10 minutes.
- /lastcall: the summary of your last call.
- /new: start a fresh conversation with me.`;

async function onTelegramMessage(chatId: number, text: string) {
  if (chatId !== OWNER_CHAT_ID) return; // only you can use this bot
  const t = text.trim();

  if (approvals.length && /^(yes|y|no|n)$/i.test(t)) {
    approvals.shift()!(/^y/i.test(t));
    return;
  }
  if (/^\/(start|help)\b/i.test(t)) return tell(HELP);
  if (/^\/?call me\b/i.test(t)) {
    try {
      const id = await startCall({ apiKey: BLAND_API_KEY, phone: OWNER_PHONE, webhookUrl });
      return tell(`Calling you now. (call ${id})`);
    } catch (e) {
      return tell(`I couldn't start the call: ${(e as Error).message}`);
    }
  }
  if (/^\/lastcall\b/i.test(t)) {
    const call = readJson<FinishedCall>(LAST_CALL_FILE);
    return tell(call ? `Last call (${call.completed_at ?? "time unknown"}):\n${call.summary ?? "(no summary)"}` : "No finished call yet.");
  }
  if (/^\/new\b/i.test(t)) {
    state.sessionId = undefined;
    saveState();
    await ensureSession();
    return tell("Started a fresh conversation.");
  }
  await sendToCommander(t);
}

async function pollTelegram() {
  for (;;) {
    try {
      const updates = (await telegram("getUpdates", {
        offset: state.telegramOffset,
        timeout: 50,
        allowed_updates: ["message"],
      })) as Array<{ update_id: number; message?: { chat: { id: number }; text?: string } }>;
      for (const u of updates) {
        state.telegramOffset = u.update_id + 1;
        saveState();
        if (u.message?.text) {
          onTelegramMessage(u.message.chat.id, u.message.text).catch((e) => console.error(e));
        }
      }
    } catch (e) {
      console.error("Telegram poll failed, retrying:", e);
      await sleep(5000);
    }
  }
}

// ---------- Commander (Claude managed agent session) ----------

let following: string | undefined;

async function ensureSession(): Promise<string> {
  if (state.sessionId) {
    const s = await sessions.retrieve(state.sessionId).catch(() => undefined);
    if (s && s.status !== "terminated") {
      follow(state.sessionId);
      return state.sessionId;
    }
  }
  const session = await sessions.create({
    agent: AGENT_ID,
    environment_id: ENVIRONMENT_ID,
    async_tools: { type: "enabled" },
    title: "Commander (Telegram)",
    resources: GITHUB_TOKEN
      ? [
          {
            type: "github_repository",
            url: GITHUB_REPO_URL,
            mount_path: "/workspace/elmarai-legal",
            authorization_token: GITHUB_TOKEN,
          },
        ]
      : [],
  });
  state.sessionId = session.id;
  saveState();
  follow(session.id);
  return session.id;
}

async function sendToCommander(text: string) {
  const id = await ensureSession();
  await sessions.events.send(id, {
    events: [{ type: "user.message", content: [{ type: "text", text }] }],
  });
  await telegram("sendChatAction", { chat_id: OWNER_CHAT_ID, action: "typing" }).catch(() => {});
}

async function runTool(name: string, input: Record<string, unknown>): Promise<string> {
  if (name === "call_owner") {
    const purpose = typeof input.purpose === "string" ? input.purpose : undefined;
    const task = purpose
      ? `You are the voice of Commander, the owner's AI assistant for the Elmarai project, calling the owner. Purpose of this call: ${purpose}. Keep it to up to 10 minutes, ask one question at a time, and repeat back the key points before saying goodbye.`
      : undefined;
    const id = await startCall({ apiKey: BLAND_API_KEY, phone: OWNER_PHONE, webhookUrl, task });
    return `Call started (call_id ${id}). The transcript arrives as a "[Call finished]" message when it ends.`;
  }
  if (name === "get_last_call") {
    const call = readJson<FinishedCall>(LAST_CALL_FILE);
    return call ? JSON.stringify(call) : "No finished call yet.";
  }
  throw new Error(`Unknown tool ${name}`);
}

// Follows the session's events: forwards Commander's replies to Telegram, runs
// the custom tools, and relays approvals. Reconnects when the stream drops.
function follow(sessionId: string) {
  if (following === sessionId) return;
  following = sessionId;

  const seen = new Set<string>();
  const closed = new Set<string>(); // tool calls that already have a result or a decision
  const started = new Set<string>(); // tool calls this process is handling
  let firstPass = true; // on (re)start, don't resend replies you already got

  type Event = Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents;

  const handle = (event: Event, live: boolean) => {
    if (!("id" in event) || seen.has(event.id)) return;
    seen.add(event.id);
    switch (event.type) {
      case "agent.message": {
        if (!live) return;
        const text = event.content.map((b) => (b.type === "text" ? b.text : "")).join("");
        if (text.trim()) tell(text);
        return;
      }
      case "user.custom_tool_result":
        closed.add(event.custom_tool_use_id);
        return;
      case "user.tool_confirmation":
        if (event.result === "deny") closed.add(event.tool_use_id);
        return;
      case "agent.tool_result":
        closed.add(event.tool_use_id);
        return;
      case "session.status_terminated":
        following = undefined;
        if (state.sessionId === sessionId) {
          state.sessionId = undefined;
          saveState();
        }
        return;
    }
  };

  // Acts on tool calls that are still open once history and stream are read.
  const act = (event: Event) => {
    if (event.type !== "agent.custom_tool_use" && event.type !== "agent.tool_use" && event.type !== "agent.mcp_tool_use") return;
    if (closed.has(event.id) || started.has(event.id)) return;
    started.add(event.id);
    const call = event;
    (async () => {
      let allowed = call.evaluated_permission === "allow";
      if (call.evaluated_permission === "ask") {
        allowed = await askOwner(`Commander wants to use ${call.name}:\n${JSON.stringify(call.input).slice(0, 600)}`);
        await sessions.events.send(sessionId, {
          events: [{ type: "user.tool_confirmation", tool_use_id: call.id, result: allowed ? "allow" : "deny" }],
        });
      }
      if (!allowed || call.type !== "agent.custom_tool_use") return;
      let text: string;
      let isError = false;
      try {
        text = await runTool(call.name, call.input as Record<string, unknown>);
      } catch (e) {
        text = `Tool failed: ${(e as Error).message}`;
        isError = true;
      }
      await sessions.events.send(sessionId, {
        events: [{ type: "user.custom_tool_result", custom_tool_use_id: call.id, content: [{ type: "text", text }], is_error: isError }],
      });
      closed.add(call.id);
    })().catch((e) => console.error("Tool call handling failed:", e));
  };

  (async () => {
    while (following === sessionId) {
      let stream: Awaited<ReturnType<typeof sessions.events.stream>> | undefined;
      try {
        stream = await sessions.events.stream(sessionId);
        const history: Event[] = [];
        for await (const e of sessions.events.list(sessionId)) history.push(e as Event);
        for (const e of history) handle(e, !firstPass);
        for (const e of history) act(e);
        firstPass = false;
        for await (const e of stream) {
          handle(e, true);
          act(e);
          if (following !== sessionId) break;
        }
      } catch (e) {
        console.log("Session stream dropped, reconnecting:", (e as Error).message);
      } finally {
        stream?.controller.abort();
      }
      await sleep(2000);
    }
  })();
}

// ---------- Bland webhook + health check ----------

createServer((req, res) => {
  if (req.method === "POST" && WEBHOOK_SECRET && req.url === `/bland/${WEBHOOK_SECRET}`) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      res.writeHead(200).end("ok");
      let call: FinishedCall;
      try {
        call = JSON.parse(body);
      } catch {
        return;
      }
      writeFileSync(LAST_CALL_FILE, JSON.stringify(call, null, 2));
      await tell(`Call finished${call.call_length ? ` (${call.call_length.toFixed(1)} min)` : ""}. Commander is filing what you said.`);
      await sendToCommander(
        `[Call finished] Summary: ${call.summary ?? "(none)"}\n\nTranscript:\n${call.concatenated_transcript ?? "(no transcript)"}`,
      ).catch((e) => console.error(e));
    });
    return;
  }
  res.writeHead(req.url === "/" ? 200 : 404).end(req.url === "/" ? "Commander is running" : "not found");
}).listen(PORT, () => console.log(`Listening on port ${PORT}`));

if (state.sessionId) ensureSession().catch((e) => console.error(e));
console.log("Commander is up. Waiting for Telegram messages.");
pollTelegram();
