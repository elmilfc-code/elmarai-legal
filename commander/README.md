# Commander

Commander is your one agent for Elmarai. You talk to it on Telegram.

- **Chat with it** about the project. It runs as a Claude managed agent with its own cloud workspace, where the `elmarai-legal` repo is checked out. It can read, edit and run code there, the way a Claude Code session does. It asks before it pushes, and it pushes only to `commander/...` branches.
- **Type `call me`** and Bland phones you straight away for a check-in of about 5 minutes.
- **When the call ends**, Bland sends the transcript back. Commander saves the key points to `commander-notes.md` in the repo and messages you a summary.

Other commands: `/lastcall` shows the summary of your last call, and `/new` starts a fresh conversation.

## What you need (about 30 minutes)

| Account | What to get | Where |
|---|---|---|
| Claude Platform | An API key | platform.claude.com → API keys (billed separately from your Claude subscription) |
| Bland | An API key and some credit | app.bland.ai → API keys |
| Telegram | A bot token, plus your numeric user ID | Message **@BotFather** and send `/newbot`. Then message **@userinfobot** to get your ID |
| GitHub (optional) | A fine-grained token: repository `elmarai-legal`, permission **Contents: Read and write** | github.com → Settings → Developer settings → Fine-grained tokens |
| Railway | An account | railway.com (it runs the bot all day; check their current pricing) |

## Step 1: Create the agent (once)

On any computer with Node 22.9 or later, copy `.env.example` to `.env` in the `commander` folder and fill in `ANTHROPIC_API_KEY`. Then run:

```
cd commander
npm install
npm run setup
```

This prints `COMMANDER_AGENT_ID=...` and `COMMANDER_ENVIRONMENT_ID=...`. Keep both lines.

## Step 2: Put it on Railway

1. On Railway, choose **New Project → Deploy from GitHub repo → elmarai-legal**.
2. Open the service's **Settings** and set **Root Directory** to `commander`. The start command `npm start` is picked up automatically.
3. Under **Settings → Networking**, click **Generate Domain**. That address is your `PUBLIC_URL`.
4. Add a **Volume** to the service, mounted at `/data`. It keeps your conversation and last call across restarts.
5. Under **Variables**, add every line from `.env.example` and fill in the values:
   - `DATA_DIR=/data`
   - `WEBHOOK_SECRET`: any long random string, such as 40 random letters
   - `OWNER_PHONE`: your mobile number with country code, such as `+447700900123`
6. Railway redeploys. Open your bot in Telegram and send `/start`.

Then try `call me`.

## Running it on your own computer instead

Fill in all of `.env`, then run `npm run local` from the `commander` folder. To start it automatically when you log in:

```
npm install -g pm2
pm2 start npm --name commander -- run local
pm2 save
pm2 startup        # prints one command; run it once
```

On your own computer, Bland can't reach the bot to send back transcripts unless you also run a tunnel, such as Cloudflare Tunnel, and set `PUBLIC_URL` to the tunnel's address. `call me` and chatting still work without one.

## Good to know

- Only your Telegram account (`TELEGRAM_OWNER_ID`) can use the bot. Messages from anyone else are ignored.
- If Commander wants to do something its safety check won't clear on its own, it asks you in Telegram. Reply `yes` or `no`. If you don't answer within 30 minutes, the answer is no.
- Costs: Claude tokens and session runtime on the Claude Platform, Bland per minute of call time, and Railway hosting.
- Bland runs its own voice model. The voice agent on the call is Bland's, following Commander's instructions, and Commander gets the transcript afterwards.
- To change what the voice agent asks, set `BLAND_TASK` and `BLAND_FIRST_LINE`, or edit `src/bland.ts`. To change Commander itself, edit the system prompt in `src/setup.ts`, then run `npm run setup` again with `COMMANDER_AGENT_ID` set.
