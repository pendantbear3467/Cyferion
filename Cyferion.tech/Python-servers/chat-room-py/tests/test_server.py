"""Exercise real local WebSocket handshakes and message handling; no external service calls."""

import asyncio
import json
import sys
import time
import unittest
import uuid
from dataclasses import replace
from pathlib import Path

import jwt
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosedError, InvalidStatus

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import ChatServer, Config, MAX_FRAME_BYTES, MAX_TEXT_CHARS, normalize_origin  # noqa: E402

SECRET = "test-only-signing-value-" * 3
ORIGIN = "https://example.test"


def make_ticket(user_id="user-one", **overrides):
    now = int(time.time())
    claims = {
        "sub": user_id,
        "iss": "cyferion-api",
        "aud": "cyferion-chat",
        "iat": now,
        "exp": now + 60,
        "jti": uuid.uuid4().hex,
    }
    claims.update(overrides)
    return jwt.encode(claims, SECRET, algorithm="HS256")


class ConfigurationTests(unittest.TestCase):
    def test_shared_secret_is_required_even_in_development(self):
        for secret in ("", "short"):
            with self.subTest(secret_length=len(secret)), self.assertRaises(ValueError):
                Config.from_env({"JWT_SECRET": secret})

    def test_development_has_local_origins(self):
        config = Config.from_env({"JWT_SECRET": SECRET})
        self.assertIn("http://localhost:3000", config.origins)
        self.assertIn("http://localhost:8080", config.origins)

    def test_production_requires_explicit_https_origins(self):
        for origins in ("", "http://example.test"):
            with self.subTest(origins=origins), self.assertRaises(ValueError):
                Config.from_env({
                    "NODE_ENV": "production", "JWT_SECRET": SECRET, "FRONTEND_ORIGINS": origins,
                })
        self.assertEqual(Config.from_env({
            "NODE_ENV": "production", "JWT_SECRET": SECRET, "FRONTEND_ORIGINS": ORIGIN,
        }).origins, (ORIGIN,))

    def test_origins_reject_credentials_paths_and_invalid_ports(self):
        for origin in (
            "https://user:password@example.test", "https://example.test/path",
            "https://example.test:bad", "https://exa\tmple.test", "https://exa\nmple.test",
            "https://example.test?", "https://example.test#", "https://example.\x7ftest",
        ):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                Config.from_env({"JWT_SECRET": SECRET, "FRONTEND_ORIGINS": origin})

    def test_invalid_port_rejected(self):
        for port in ("0", "65536", "bad"):
            with self.subTest(port=port), self.assertRaises(ValueError):
                Config.from_env({"JWT_SECRET": SECRET, "CHAT_PORT": port})

    def test_origins_drop_default_ports_and_preserve_ipv6_brackets(self):
        for configured, expected in (
            ("https://example.test:443", "https://example.test"),
            ("http://example.test:80", "http://example.test"),
            ("https://example.test:8443", "https://example.test:8443"),
            ("https://[::1]:443", "https://[::1]"),
            ("http://[::1]:80", "http://[::1]"),
            ("http://[::1]:8080", "http://[::1]:8080"),
        ):
            with self.subTest(configured=configured):
                self.assertEqual(normalize_origin(configured), expected)


class ChatIntegrationTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.chat = ChatServer(Config(SECRET, (ORIGIN,)))
        self.server = await self.chat.serve(host="127.0.0.1", port=0)
        self.port = self.server.sockets[0].getsockname()[1]

    async def asyncTearDown(self):
        self.server.close()
        await self.server.wait_closed()
        self.assertEqual(self.chat.clients, {})
        self.assertEqual(self.chat.connections, set())

    def connection(self, ticket=None, origin=ORIGIN, path="/chat/ws"):
        query = f"?ticket={ticket}" if ticket is not None else ""
        return connect(f"ws://127.0.0.1:{self.port}{path}{query}", origin=origin, proxy=None, open_timeout=2)

    async def receive(self, socket):
        return json.loads(await asyncio.wait_for(socket.recv(), timeout=2))

    async def assert_rejected(self, ticket=None, origin=ORIGIN, status=401, path="/chat/ws"):
        with self.assertRaises(InvalidStatus) as caught:
            async with self.connection(ticket, origin, path):
                self.fail("Handshake should have been rejected")
        self.assertEqual(caught.exception.response.status_code, status)

    async def test_health_is_plain_http_without_authentication(self):
        reader, writer = await asyncio.open_connection("127.0.0.1", self.port)
        writer.write(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        await writer.drain()
        response = await asyncio.wait_for(reader.read(), timeout=2)
        writer.close()
        await writer.wait_closed()
        self.assertTrue(response.startswith(b"HTTP/1.1 200"))
        self.assertTrue(response.endswith(b"ok\n"))
        self.assertEqual(self.chat.used_tickets, {})

    async def test_missing_invalid_expired_and_wrong_claims_are_rejected(self):
        cases = [
            None, "not-a-jwt", make_ticket(exp=int(time.time()) - 1),
            make_ticket(aud="another-service"), make_ticket(iss="another-issuer"),
            make_ticket(sub=""), make_ticket(exp=int(time.time()) + 600),
            make_ticket(jti=""), make_ticket(iat=int(time.time()) + 60),
            make_ticket(iat=float("inf")), make_ticket(exp=float("inf")),
            jwt.encode({"sub": "user-one", "exp": int(time.time()) + 60}, SECRET, algorithm="HS256"),
            jwt.encode({"sub": "user-one"}, "wrong-test-signing-value-" * 3, algorithm="HS256"),
        ]
        for ticket in cases:
            with self.subTest(ticket_case=cases.index(ticket)):
                await self.assert_rejected(ticket)

    async def test_origin_allowlist_and_missing_origin(self):
        for origin in ("https://untrusted.test", None, "null"):
            with self.subTest(origin=origin):
                await self.assert_rejected(make_ticket(), origin, status=403)

    async def test_default_port_configuration_accepts_browser_canonical_origin(self):
        self.chat.config = Config.from_env({
            "NODE_ENV": "production", "JWT_SECRET": SECRET,
            "FRONTEND_ORIGINS": "https://example.test:443",
        })
        async with self.connection(make_ticket(), origin="https://example.test") as socket:
            self.assertEqual((await self.receive(socket))["type"], "welcome")

    async def test_unknown_path_and_duplicate_query_rejected(self):
        await self.assert_rejected(make_ticket(), status=404, path="/other")
        ticket = make_ticket()
        await self.assert_rejected(f"{ticket}&ticket={ticket}")

    async def test_absolute_and_fragment_request_targets_are_rejected(self):
        for target in ("http://example.test/health", "/health#fragment"):
            with self.subTest(target=target):
                reader, writer = await asyncio.open_connection("127.0.0.1", self.port)
                writer.write(f"GET {target} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode())
                await writer.drain()
                response = await asyncio.wait_for(reader.read(), timeout=2)
                writer.close()
                await writer.wait_closed()
                self.assertTrue(response.startswith(b"HTTP/1.1 400"))

    async def test_ticket_is_single_use(self):
        ticket = make_ticket()
        async with self.connection(ticket) as socket:
            self.assertEqual((await self.receive(socket))["type"], "welcome")
        await self.assert_rejected(ticket)

    async def test_authenticated_users_receive_presence_and_text(self):
        async with self.connection(make_ticket()) as first:
            first_welcome = await self.receive(first)
            self.assertEqual(first_welcome["peers"], [])
            async with self.connection(make_ticket("user-two")) as second:
                second_welcome = await self.receive(second)
                self.assertEqual(second_welcome["peers"], [first_welcome["id"]])
                self.assertEqual(await self.receive(first), {"type": "peer-join", "id": second_welcome["id"]})
                await first.send(json.dumps({"type": "chat", "text": " hello "}))
                expected = {"type": "chat", "from": first_welcome["id"], "text": "hello"}
                self.assertEqual(await self.receive(first), expected)
                self.assertEqual(await self.receive(second), expected)
            self.assertEqual(await self.receive(first), {"type": "peer-leave", "id": second_welcome["id"]})

    async def test_malformed_messages_do_not_terminate_valid_connection(self):
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            for raw in ("null", "[]", '"text"', "not json"):
                await socket.send(raw)
                self.assertEqual(await self.receive(socket), {"type": "error", "error": "invalid_message"})
            await socket.send(json.dumps({"type": "chat", "text": "still connected"}))
            self.assertEqual((await self.receive(socket))["text"], "still connected")

    async def test_message_schema_and_text_length_are_bounded(self):
        for message in (
            {"type": "offer", "to": "someone"},
            {"type": "chat", "text": "hello", "from": "forged"},
            {"type": "chat", "text": " "},
            {"type": "chat", "text": "x" * (MAX_TEXT_CHARS + 1)},
            {"type": "chat", "text": 42},
        ):
            with self.subTest(message_type=message["type"]):
                async with self.connection(make_ticket()) as socket:
                    await self.receive(socket)
                    await socket.send(json.dumps(message))
                    self.assertEqual((await self.receive(socket))["error"], "invalid_message")

    async def test_deep_json_and_binary_frames_are_rejected_cleanly(self):
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            for raw in ("[" * 2_000 + "]" * 2_000, b"binary"):
                await socket.send(raw)
                self.assertEqual((await self.receive(socket))["error"], "invalid_message")
            await socket.send(json.dumps({"type": "chat", "text": "valid"}))
            self.assertEqual((await self.receive(socket))["text"], "valid")

    async def test_repeated_invalid_messages_close_offending_client(self):
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            for _ in range(5):
                await socket.send("null")
                await self.receive(socket)
            with self.assertRaises(ConnectionClosedError) as caught:
                await socket.recv()
            self.assertEqual(caught.exception.rcvd.code, 1008)

    async def test_message_rate_limit_is_shared_across_user_connections(self):
        self.chat.config = replace(self.chat.config, messages_per_minute=1)
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            await socket.send(json.dumps({"type": "chat", "text": "one"}))
            await self.receive(socket)
            await socket.send(json.dumps({"type": "chat", "text": "two"}))
            with self.assertRaises(ConnectionClosedError) as caught:
                await socket.recv()
            self.assertEqual(caught.exception.rcvd.code, 1008)
        async with self.connection(make_ticket()) as next_socket:
            await self.receive(next_socket)
            await next_socket.send(json.dumps({"type": "chat", "text": "three"}))
            with self.assertRaises(ConnectionClosedError):
                await next_socket.recv()

    async def test_user_connection_limit(self):
        self.chat.config = replace(self.chat.config, max_connections_per_user=1)
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            await self.assert_rejected(make_ticket(), status=429)

    async def test_global_connection_limit(self):
        self.chat.config = replace(self.chat.config, max_clients=1)
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            await self.assert_rejected(make_ticket("user-two"), status=503)

    async def test_connection_attempt_limit_survives_reconnect(self):
        self.chat.config = replace(self.chat.config, connections_per_minute=1)
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
        await self.assert_rejected(make_ticket(), status=429)

    async def test_idle_unauthenticated_sockets_are_bounded_and_capacity_recovers(self):
        self.chat.config = replace(self.chat.config, max_clients=1, max_pending_handshakes=1)
        writers = []
        try:
            for _ in range(2):
                _, writer = await asyncio.open_connection("127.0.0.1", self.port)
                writers.append(writer)
            self.assertEqual(len(self.chat.connections), 2)
            reader, rejected = await asyncio.open_connection("127.0.0.1", self.port)
            self.assertEqual(await asyncio.wait_for(reader.read(), timeout=2), b"")
            rejected.close()
            await rejected.wait_closed()
            self.assertEqual(len(self.chat.connections), 2)
        finally:
            for writer in writers:
                writer.close()
                await writer.wait_closed()
        async with asyncio.timeout(2):
            while self.chat.connections:
                await asyncio.sleep(0)
        async with self.connection(make_ticket()) as socket:
            self.assertEqual((await self.receive(socket))["type"], "welcome")

    async def test_frame_limit_is_enforced(self):
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            await socket.send("x" * (MAX_FRAME_BYTES + 1))
            with self.assertRaises(ConnectionClosedError) as caught:
                await socket.recv()
            self.assertEqual(caught.exception.rcvd.code, 1009)

    async def test_connections_expire_and_require_a_new_session_ticket(self):
        self.chat.config = replace(self.chat.config, max_connection_seconds=0.02)
        async with self.connection(make_ticket()) as socket:
            await self.receive(socket)
            with self.assertRaises(ConnectionClosedError) as caught:
                await asyncio.wait_for(socket.recv(), timeout=2)
            self.assertEqual(caught.exception.rcvd.code, 1008)


class SlowReceiverTests(unittest.IsolatedAsyncioTestCase):
    async def test_send_timeout_evicts_transport_instead_of_retaining_slow_receiver(self):
        chat = ChatServer(Config(SECRET, (ORIGIN,), send_timeout_seconds=0.01))

        class Transport:
            aborted = False

            def abort(self):
                self.aborted = True

        class SlowSocket:
            transport = Transport()

            async def send(self, _message):
                await asyncio.Future()

        socket = SlowSocket()
        self.assertFalse(await asyncio.wait_for(chat.send_safe(socket, {"type": "chat"}), timeout=1))
        self.assertTrue(socket.transport.aborted)


if __name__ == "__main__":
    unittest.main()
