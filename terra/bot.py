"""Optional single-owner Discord DM interface for Terra."""
import asyncio
import logging
import os
import re

import discord
import httpx

LOG = logging.getLogger("terra.bot")
OWNER = int(os.environ["TERRA_DISCORD_USER_ID"])
TOKEN = os.environ["TERRA_TOKEN"]
API = os.getenv("TERRA_API_URL", "http://127.0.0.1:8765").rstrip("/")
intents = discord.Intents.default()
intents.message_content = True
client = discord.Client(intents=intents)
notifier = None


async def api(path, method="GET", data=None):
    async with httpx.AsyncClient(timeout=70, follow_redirects=False, trust_env=False) as session:
        response = await session.request(method, API + path,
            headers={"Authorization": "Bearer " + TOKEN}, json=data)
        response.raise_for_status()
        return response.json()


COMMANDS = ("Commands: !help, !status, !devices, !tasks, !task description, !done id, "
            "!repos, !analyze repository-id, !ask message")


def is_owner_dm(message):
    """Only the configured owner may command Terra, and only through direct messages."""
    return not message.author.bot and message.author.id == OWNER and message.guild is None


async def find_repository(prefix):
    """Resolve a full or abbreviated (8+ hex characters) repository id to a registered one."""
    prefix = prefix.strip().lower()
    if not re.fullmatch(r"[a-f0-9]{8,24}", prefix):
        return None
    matches = [r for r in await api("/api/repositories") if r["id"].startswith(prefix)]
    return matches[0] if len(matches) == 1 else None


async def send(destination, text):
    text = str(text)
    for start in range(0, min(len(text), 12000), 1800):
        await destination.send(text[start:start + 1800], allowed_mentions=discord.AllowedMentions.none())


async def alerts():
    cursor = None
    while not client.is_closed():
        try:
            if cursor is None:
                cursor = (await api("/api/events/latest"))["id"]
            else:
                for event in await api("/api/events?after=" + str(cursor)):
                    user = await client.fetch_user(OWNER)
                    await send(user, "Terra status change: " + event["service"] + " → " + event["status"])
                    cursor = event["id"]
        except (httpx.HTTPError, discord.DiscordException, KeyError, ValueError):
            LOG.warning("Notification poll failed; retrying")
        await asyncio.sleep(15)


@client.event
async def on_ready():
    global notifier
    if notifier is None or notifier.done():
        notifier = asyncio.create_task(alerts())
    LOG.info("Terra Discord bot ready")


@client.event
async def on_message(message):
    if not is_owner_dm(message):
        return
    command, _, argument = message.content.strip().partition(" ")
    if not command.startswith("!"):
        return
    try:
        if command == "!help":
            await send(message.channel, COMMANDS)
        elif command == "!status":
            result = await api("/api/status")
            s = result["sample"]
            if not s:
                await send(message.channel, "No monitoring sample yet.")
            else:
                values = ["CPU: " + str(s["cpu_percent"]) + "%", "RAM: " + str(s["ram_percent"]) + "%", "Disk: " + str(s["disk_percent"]) + "%"]
                values += [name + ": " + item["status"] for name, item in s["services"].items()]
                await send(message.channel, "\n".join(values))
        elif command == "!devices":
            items = await api("/api/devices")
            await send(message.channel, "\n".join(d["id"] + ": " + d["status"] + (" | CPU " + str(d["sample"]["cpu_percent"]) + "% | RAM " + str(d["sample"]["ram_percent"]) + "%" if d["sample"] else "") for d in items) or "No devices enrolled.")
        elif command == "!tasks":
            items = await api("/api/tasks")
            await send(message.channel, "\n".join("#"+str(t["id"])+" ["+t["status"]+"] "+t["title"] for t in items) or "No tasks.")
        elif command == "!task" and argument.strip():
            task = await api("/api/tasks", "POST", {"title": argument})
            await send(message.channel, "Task #" + str(task["id"]) + " added.")
        elif command == "!done" and argument.isdecimal():
            task = await api("/api/tasks/" + argument, "PATCH", {"status": "done"})
            await send(message.channel, "Task #" + str(task["id"]) + " marked done.")
        elif command == "!repos":
            items = await api("/api/repositories")
            await send(message.channel, "\n".join(
                r["id"] + " " + r["owner"] + "/" + r["name"] + " [" + r["analysis_status"] + "] "
                + (r["commit"] or "unknown")[:12]
                for r in items
            ) or "No repositories registered.")
        elif command == "!analyze" and argument.strip():
            repository = await find_repository(argument)
            if repository is None:
                await send(message.channel, "Unknown or ambiguous repository id. Use !repos.")
            else:
                item = await api("/api/repositories/" + repository["id"] + "/analyses", "POST")
                await send(message.channel, "Repository analysis " + item["id"] + " " + item["status"] + ".")
        elif command == "!ask" and argument.strip():
            await send(message.channel, (await api("/api/chat", "POST", {"message": argument}))["reply"])
        else:
            await send(message.channel, COMMANDS)
    except (httpx.HTTPError, KeyError, ValueError):
        await send(message.channel, "Terra request failed. Check API connectivity, command input or model configuration.")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    client.run(os.environ["DISCORD_TOKEN"])
