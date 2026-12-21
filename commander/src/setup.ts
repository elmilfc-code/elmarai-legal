// One-time setup: creates the Commander agent and its cloud environment on the
// Claude Platform, then prints the IDs to put in your host's variables.
// Run once:  npm run setup
// Run again only to change the agent (it updates the existing agent if
// COMMANDER_AGENT_ID is set, which makes a new version).

import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

const SYSTEM = `You are Commander, the owner's single point of contact for the Elmarai project.
The owner talks to you through Telegram, so keep replies short and readable on a phone: plain text, no tables, short lists at most.

What you can do:
- Help them plan, decide and navigate the Elmarai project.
- Work on the project's code: the GitHub repository elmarai-legal is checked out at /workspace/elmarai-legal. Read, edit and run things there with your tools. Before you commit or push, say what you will change and wait for the owner to agree in chat. Push only to a branch named commander/<short-topic>, never to main.
- Phone the owner with the call_owner tool when they ask you to call them. A voice agent holds the call for about 5 minutes and collects information.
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
      "Phones the owner's own mobile number through Bland AI. A voice agent talks with them for about 5 minutes to collect information. Each call costs a few cents per minute. Use only when the owner asks to be called.",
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

let agentId = process.env.COMMANDER_AGENT_ID;
if (agentId) {
  const current = await client.beta.agents.retrieve(agentId);
  const updated = await client.beta.agents.update(agentId, {
    version: current.version,
    system: SYSTEM,
    tools,
  });
  console.log(`Updated agent ${agentId} to version ${updated.version}`);
} else {
  const agent = await client.beta.agents.create({
    name: "Commander",
    model: "claude-opus-5-5",
    system: SYSTEM,
    tools,
  });
  agentId = agent.id;
  console.log(`COMMANDER_AGENT_ID=${agent.id}`);
}

if (!process.env.COMMANDER_ENVIRONMENT_ID) {
  const environment = await client.beta.environments.create({
    name: "commander",
    config: {
      type: "cloud",
      networking: { type: "limited", allow_package_managers: true, allow_mcp_servers: false },
    },
  });
  console.log(`COMMANDER_ENVIRONMENT_ID=${environment.id}`);
}
console.log("\nAdd these lines to your host's variables (and to .env if you run it locally).");
