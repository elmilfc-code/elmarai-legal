// Starts a Bland AI phone call to the owner. Bland POSTs the finished call
// (transcript, summary, recording) to `webhookUrl` when the call ends.

const BLAND_API = "https://api.bland.ai/v1";

export const DEFAULT_CALL_TASK = `You are the voice of "Commander", the owner's personal AI assistant for the Elmarai project.
You are calling the owner because they asked you to. The call lasts up to 10 minutes; wrap up politely before then.
Your job is to collect information the Commander needs:
1. Ask what they want worked on next for Elmarai, and why it matters.
2. Ask about any deadlines, people involved, or decisions they are waiting on.
3. Ask if there is anything else the Commander should remember.
Ask one question at a time, keep replies short and natural, and repeat back the key points before you say goodbye.
If they ask you to hang up, say goodbye and end the call.`;

export const DEFAULT_FIRST_LINE =
  "Hi, it's Commander calling, like you asked. Have you got a few minutes to go over what you want me to work on?";

export async function startCall(opts: {
  apiKey: string;
  phone: string;
  webhookUrl?: string;
  task?: string;
}): Promise<string> {
  const body: Record<string, unknown> = {
    phone_number: opts.phone,
    task: opts.task || process.env.BLAND_TASK || DEFAULT_CALL_TASK,
    first_sentence: process.env.BLAND_FIRST_LINE || DEFAULT_FIRST_LINE,
    model: process.env.BLAND_MODEL || "base",
    wait_for_greeting: true,
    record: true,
    max_duration: Number(process.env.BLAND_MAX_MINUTES || 10),
  };
  if (process.env.BLAND_VOICE) body.voice = process.env.BLAND_VOICE;
  if (opts.webhookUrl) body.webhook = opts.webhookUrl;

  const res = await fetch(`${BLAND_API}/calls`, {
    method: "POST",
    headers: { authorization: opts.apiKey, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: { call_id?: string } = {};
  try {
    data = JSON.parse(text);
  } catch {}
  if (!res.ok || !data.call_id) throw new Error(`Bland refused the call (${res.status}): ${text}`);
  return data.call_id;
}

// The fields Commander uses from Bland's end-of-call webhook. Bland sends more.
export interface FinishedCall {
  call_id?: string;
  status?: string;
  call_length?: number;
  summary?: string;
  concatenated_transcript?: string;
  recording_url?: string;
  completed_at?: string;
}
