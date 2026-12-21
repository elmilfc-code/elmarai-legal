#!/usr/bin/env node
// Starts an outbound call from a Bland AI agent to your phone, then prints
// the transcript when the call ends.
//
// Usage:
//   export BLAND_API_KEY=...         # from app.bland.ai -> API keys
//   node bland/call-me.mjs +15551234567
//
// Optional env vars:
//   BLAND_TASK         override the agent's instructions (see DEFAULT_TASK)
//   BLAND_FIRST_LINE   override the agent's opening sentence
//   BLAND_VOICE        a Bland voice name, e.g. "maya" (default: Bland's default)
//   BLAND_MODEL        "base" (default, all features) or "turbo" (faster, fewer features)

const API = "https://api.bland.ai/v1";

const DEFAULT_TASK = `You are a friendly assistant calling on behalf of Elmarai.
This is a test call to the owner to check that the phone agent works.
Greet them, confirm you can hear each other, and ask whether they would like
you to change anything about how you sound or what you say.
Keep replies short and natural. If they ask you to hang up, say goodbye and end the call.`;

const DEFAULT_FIRST_LINE =
  "Hi, this is your Elmarai phone assistant calling to test the setup. Can you hear me okay?";

const apiKey = process.env.BLAND_API_KEY;
const phone = process.argv[2];

if (!apiKey) fail("Set BLAND_API_KEY first (Bland dashboard -> API keys).");
if (!phone || !/^\+\d{8,15}$/.test(phone)) {
  fail("Give the number to call in E.164 format, e.g. node bland/call-me.mjs +15551234567");
}

const headers = { authorization: apiKey, "content-type": "application/json" };

const body = {
  phone_number: phone,
  task: process.env.BLAND_TASK || DEFAULT_TASK,
  first_sentence: process.env.BLAND_FIRST_LINE || DEFAULT_FIRST_LINE,
  model: process.env.BLAND_MODEL || "base",
  wait_for_greeting: true,
  record: true,
  max_duration: 5, // minutes
};
if (process.env.BLAND_VOICE) body.voice = process.env.BLAND_VOICE;

const start = await request("POST", "/calls", body);
if (!start.call_id) fail(`Bland did not start the call: ${JSON.stringify(start)}`);
console.log(`Calling ${phone}... (call_id ${start.call_id})`);

// Poll until the call has finished, then print the transcript.
for (;;) {
  await new Promise((r) => setTimeout(r, 5000));
  const call = await request("GET", `/calls/${start.call_id}`);
  if (call.completed || ["completed", "failed", "no-answer", "busy"].includes(call.status)) {
    console.log(`\nCall ended: ${call.status ?? "completed"}` +
      (call.call_length != null ? `, ${call.call_length} min` : ""));
    if (call.concatenated_transcript) console.log(`\nTranscript:\n${call.concatenated_transcript}`);
    if (call.recording_url) console.log(`\nRecording: ${call.recording_url}`);
    break;
  }
  process.stdout.write(".");
}

async function request(method, path, json) {
  const res = await fetch(API + path, {
    method,
    headers,
    body: json ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) fail(`Bland API ${method} ${path} failed (${res.status}): ${text}`);
  return data;
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
