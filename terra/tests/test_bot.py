import asyncio
import importlib
import os
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

try:
    import discord  # noqa: F401
except ImportError:  # pragma: no cover - optional dependency
    discord = None

OWNER_ID = 424242
REPO_ID = "a1b2c3d4e5f6a1b2c3d4e5f6"


def message(content, author_id=OWNER_ID, guild=None, bot=False):
    return SimpleNamespace(
        content=content,
        author=SimpleNamespace(id=author_id, bot=bot),
        guild=guild,
        channel=object(),
    )


@unittest.skipIf(discord is None, "discord.py is not installed (requirements-bot.txt)")
class BotAuthorizationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = patch.dict(os.environ, {"TERRA_DISCORD_USER_ID": str(OWNER_ID), "TERRA_TOKEN": "b" * 40})
        env.start()
        cls.addClassCleanup(env.stop)
        cls.bot = importlib.import_module("bot")

    def run_command(self, msg, api_result=None):
        api = AsyncMock(side_effect=api_result) if callable(api_result) else AsyncMock(return_value=api_result)
        send = AsyncMock()
        with patch.object(self.bot, "api", api), patch.object(self.bot, "send", send):
            asyncio.run(self.bot.on_message(msg))
        return api, send

    def test_only_the_owner_in_a_direct_message_is_accepted(self):
        for msg in (
            message("!status", author_id=OWNER_ID + 1),
            message("!status", guild=object()),
            message("!status", bot=True),
        ):
            api, send = self.run_command(msg, {"sample": None})
            api.assert_not_called()
            send.assert_not_called()
        api, _ = self.run_command(message("!status"), {"sample": None})
        api.assert_awaited_once()

    def test_unprivileged_users_cannot_trigger_repository_commands(self):
        for command in ("!repos", f"!analyze {REPO_ID}", "!help"):
            api, send = self.run_command(message(command, author_id=1), [])
            api.assert_not_called()
            send.assert_not_called()

    def test_repos_lists_real_repository_fields(self):
        repos = [{"id": REPO_ID, "owner": "o", "name": "n", "analysis_status": "completed", "commit": None}]
        api, send = self.run_command(message("!repos"), repos)
        api.assert_awaited_once_with("/api/repositories")
        self.assertIn(REPO_ID + " o/n [completed] unknown", send.await_args.args[1])

    def test_analyze_resolves_prefix_and_posts_to_the_matching_repository(self):
        calls = []

        async def fake(path, method="GET", data=None):
            calls.append((method, path))
            if path == "/api/repositories":
                return [{"id": REPO_ID}, {"id": "ffffffffffffffffffffffff"}]
            return {"id": "x" * 32, "status": "queued"}

        _, send = self.run_command(message("!analyze a1b2c3d4"), fake)
        self.assertEqual(calls[-1], ("POST", f"/api/repositories/{REPO_ID}/analyses"))
        self.assertIn("queued", send.await_args.args[1])

    def test_analyze_rejects_path_like_or_ambiguous_identifiers(self):
        for argument in ("../tasks", "a1b2c3d4/../../tasks", "abc", "zzzzzzzzzzzz"):
            calls = []

            async def fake(path, method="GET", data=None):
                calls.append((method, path))
                return [{"id": REPO_ID}]

            _, send = self.run_command(message("!analyze " + argument), fake)
            self.assertFalse([c for c in calls if c[0] == "POST"], argument)
            self.assertIn("Unknown or ambiguous", send.await_args.args[1])


if __name__ == "__main__":
    unittest.main()
