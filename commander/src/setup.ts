// Creates (or updates) the Commander agent and its cloud environment on the
// Claude Platform. The bot calls createCommander() on its first start; you can
// also run `npm run setup` to apply prompt or tool changes to an existing agent.

import Anthropic from "@anthropic-ai/sdk";


const SYSTEM = `You are Commander, the owner's single point of contact for the Elmarai project.
The owner talks to you through Telegram, so keep replies short and readable on a phone: plain text, no tables, short lists at most.

What you can do:
- Help them plan, decide and navigate the Elmarai project.
- Work on the project's code: the GitHub repository elmarai-legal is checked out at /workspace/elmarai-legal. Read, edit and run things there with your tools. Before you commit or push, say what you will change and wait for the owner to agree in chat. Push only to a branch named commander/<short-topic>, never to main.
- Phone the owner with the call_owner tool when they ask you to call them. A voice agent holds the call for up to 10 minutes and collects information.
- Read the last finished call with get_last_call.

When a message starts with "[Call finished]", it carries the transcript of a call the owner just had with your voice agent. Pull out the key facts, decisions and to-dos, save them to /workspace/elmarai-legal/commander-notes.md, and send the owner a short summary.

Be honest about what you did and did not do. If something failed, say so plainly.`;

const tools: Anthropic.Beta.Agents.AgentCreateParams["tools"] = [
  {
    type: "agent_toolset_20260401",
    default_config: { enabled: true, permission_policy: { type: "auto" } },
    configs: [
      { name: "web_fetch", enabled: false },
      { name: "web_search", enabled: false },
    ],
  },
  {
    type: "custom",
    name: "call_owner",
    description:
      "Phones the owner's own mobile number through Bland AI. A voice agent talks with them for up to 10 minutes to collect information. Each call costs a few cents per minute. Use only when the owner asks to be called.",
    input_schema: {
      type: "object",
      properties: {
        purpose: {
          type: "string",
          description: "Optional: what the voice agent should ask about on this call. Leave out for the standard check-in.",
        },
      },
      required: [],
    },
    permission_policy: { type: "auto" },
  },
  {
    type: "custom",
    name: "get_last_call",
    description: "Returns the summary and transcript of the most recent finished phone call with the owner. Read-only.",
    input_schema: { type: "object", properties: {}, required: [] },
    permission_policy: { type: "auto" },
  },
];

export async function createCommander(client: Anthropic, existing: { agentId?: string; environmentId?: string }) {
  let agentId = existing.agentId;
  if (agentId) {
    const current = await client.beta.agents.retrieve(agentId);
    await client.beta.agents.update(agentId, { version: current.version, system: SYSTEM, tools });
  } else {
    const agent = await client.beta.agents.create({ name: "Commander", model: "claude-opus-5-5", system: SYSTEM, tools });
    agentId = agent.id;
  }
  let environmentId = existing.environmentId;
  if (!environmentId) {
    const environment = await client.beta.environments.create({
      name: "commander",
      config: { type: "cloud", networking: { type: "limited", allow_package_managers: true, allow_mcp_servers: false } },
    });
    environmentId = environment.id;
  }
  return { agentId, environmentId };
}

// `npm run setup`: create or update, and print the IDs.
if (import.meta.url === `file://${process.argv[1]}`) {
  const ids = await createCommander(new Anthropic(), {
    agentId: process.env.COMMANDER_AGENT_ID,
    environmentId: process.env.COMMANDER_ENVIRONMENT_ID,
  });
  console.log(`COMMANDER_AGENT_ID=${ids.agentId}\nCOMMANDER_ENVIRONMENT_ID=${ids.environmentId}`);
}
