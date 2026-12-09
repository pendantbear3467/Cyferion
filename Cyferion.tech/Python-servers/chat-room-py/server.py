"""Authenticated, bounded text chat. Conversation history is deliberately ephemeral."""

import asyncio
import json
import logging
import os
import time
import uuid
from collections import deque
from dataclasses import dataclass
from http import HTTPStatus
from urllib.parse import parse_qs, urlsplit

import jwt
from websockets.asyncio.connection import Connection
from websockets.asyncio.server import ServerConnection, serve
from websockets.datastructures import MultipleValuesError
from websockets.exceptions import ConnectionClosed

LOGGER = logging.getLogger("cyferion.chat")
MAX_FRAME_BYTES = 16_384
MAX_TEXT_CHARS = 2_000
TICKET_AUDIENCE = "cyferion-chat"
TICKET_ISSUER = "cyferion-api"


def normalize_origin(value):
    """Accept a browser origin rather than a URL with credentials, query, or path."""
    try:
        # urlsplit removes tabs/newlines before parsing. Reject them instead of
        # silently turning an invalid configuration/header into an allowed origin.
        if not isinstance(value, str) or any(
            character.isspace() or ord(character) < 32 or ord(character) == 127
            for character in value
        ):
            raise ValueError("Invalid origin characters")
        parsed = urlsplit(value)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.path not in {"", "/"}
            or parsed.query
            or parsed.fragment
            or "?" in value
            or "#" in value
        ):
            raise ValueError("FRONTEND_ORIGINS must contain HTTP(S) origins")
        default_port = 443 if parsed.scheme == "https" else 80
        port = f":{parsed.port}" if parsed.port not in {None, default_port} else ""
        host = f"[{parsed.hostname}]" if ":" in parsed.hostname else parsed.hostname
        return f"{parsed.scheme}://{host}{port}"
    except (TypeError, ValueError) as exc:
        raise ValueError("FRONTEND_ORIGINS must contain HTTP(S) origins") from exc


@dataclass(frozen=True)
class Config:
    jwt_secret: str
    origins: tuple[str, ...]
    host: str = "0.0.0.0"
    port: int = 6789
    max_clients: int = 100
    max_pending_handshakes: int = 20
    max_connections_per_user: int = 3
    connections_per_minute: int = 10
    messages_per_minute: int = 30
    max_connection_seconds: int = 3_600
    send_timeout_seconds: float = 3

    @classmethod
    def from_env(cls, environ=None):
        env = os.environ if environ is None else environ
        secret = env.get("JWT_SECRET", "").strip()
        if len(secret) < 32:
            raise ValueError("JWT_SECRET must contain at least 32 characters and match the API")
        production = env.get("NODE_ENV") == "production"
        raw_origins = env.get("FRONTEND_ORIGINS", "")
        if not raw_origins and not production:
            raw_origins = (
                "http://localhost:3000,http://127.0.0.1:3000,"
                "http://localhost:8080,http://127.0.0.1:8080"
            )
        origins = tuple(normalize_origin(item.strip()) for item in raw_origins.split(",") if item.strip())
        if not origins:
            raise ValueError("FRONTEND_ORIGINS must be configured")
        if production and any(not origin.startswith("https://") for origin in origins):
            raise ValueError("Production FRONTEND_ORIGINS must use HTTPS")
        try:
            port = int(env.get("CHAT_PORT", "6789"))
            if not 1 <= port <= 65_535:
                raise ValueError
        except ValueError as exc:
            raise ValueError("CHAT_PORT must be a valid TCP port") from exc
        return cls(jwt_secret=secret, origins=origins, port=port)


@dataclass
class Client:
    socket: object
    user_id: str


class ChatServer:
    def __init__(self, config):
        self.config = config
        self.clients = {}
        self.used_tickets = {}
        self.connection_attempts = {}
        self.message_times = {}
        self.connections = set()

    def _prune(self):
        now = time.time()
        self.used_tickets = {
            token_id: expires for token_id, expires in self.used_tickets.items() if expires > now
        }
        threshold = time.monotonic() - 60
        for table in (self.connection_attempts, self.message_times):
            for user_id, entries in list(table.items()):
                while entries and entries[0] <= threshold:
                    entries.popleft()
                if not entries:
                    table.pop(user_id, None)

    @staticmethod
    def _allow(table, user_id, limit):
        now = time.monotonic()
        entries = table.setdefault(user_id, deque())
        while entries and entries[0] <= now - 60:
            entries.popleft()
        if len(entries) >= limit:
            return False
        entries.append(now)
        return True

    def process_request(self, connection, request):
        """Authenticate before upgrading; never log request paths containing tickets."""
        try:
            parsed = urlsplit(request.path)
        except ValueError:
            return connection.respond(HTTPStatus.BAD_REQUEST, "Invalid request\n")
        if parsed.scheme or parsed.netloc or parsed.fragment or not request.path.startswith("/"):
            return connection.respond(HTTPStatus.BAD_REQUEST, "Invalid request\n")
        if parsed.path == "/health" and not parsed.query:
            return connection.respond(HTTPStatus.OK, "ok\n")
        if parsed.path != "/chat/ws":
            return connection.respond(HTTPStatus.NOT_FOUND, "Not found\n")
        try:
            origin = request.headers.get("Origin", "")
            if normalize_origin(origin) not in self.config.origins:
                return connection.respond(HTTPStatus.FORBIDDEN, "Origin not allowed\n")
        except (ValueError, KeyError, MultipleValuesError):
            return connection.respond(HTTPStatus.FORBIDDEN, "Origin not allowed\n")

        try:
            params = parse_qs(parsed.query, keep_blank_values=True, max_num_fields=4)
            if set(params) != {"ticket"} or len(params["ticket"]) != 1:
                raise ValueError("invalid query")
            ticket = params["ticket"][0]
            if not ticket or len(ticket) > 2_048:
                raise ValueError("invalid ticket size")
            claims = jwt.decode(
                ticket,
                self.config.jwt_secret,
                algorithms=["HS256"],
                audience=TICKET_AUDIENCE,
                issuer=TICKET_ISSUER,
                options={"require": ["exp", "iat", "sub", "jti"], "strict_aud": True},
            )
            if (
                not isinstance(claims["sub"], str)
                or not 1 <= len(claims["sub"]) <= 128
                or not isinstance(claims["jti"], str)
                or not 1 <= len(claims["jti"]) <= 128
                or type(claims["iat"]) not in {int, float}
                or type(claims["exp"]) not in {int, float}
                or not 0 < claims["exp"] - claims["iat"] <= 90
            ):
                raise ValueError("invalid claims")
        except (jwt.InvalidTokenError, ValueError, KeyError, TypeError, OverflowError):
            return connection.respond(HTTPStatus.UNAUTHORIZED, "Invalid chat ticket\n")

        self._prune()
        if claims["jti"] in self.used_tickets:
            return connection.respond(HTTPStatus.UNAUTHORIZED, "Chat ticket already used\n")
        if len(self.used_tickets) >= 10_000 or len(self.clients) >= self.config.max_clients:
            return connection.respond(HTTPStatus.SERVICE_UNAVAILABLE, "Chat is full\n")
        active = sum(client.user_id == claims["sub"] for client in self.clients.values())
        if active >= self.config.max_connections_per_user or not self._allow(
            self.connection_attempts, claims["sub"], self.config.connections_per_minute
        ):
            return connection.respond(HTTPStatus.TOO_MANY_REQUESTS, "Connection limit reached\n")
        self.used_tickets[claims["jti"]] = claims["exp"]
        connection.chat_user_id = claims["sub"]
        return None

    async def send_safe(self, socket, payload):
        try:
            await asyncio.wait_for(
                socket.send(json.dumps(payload)), timeout=self.config.send_timeout_seconds
            )
            return True
        except TimeoutError:
            # Cancelling send alone can leave a backpressured connection alive,
            # slowing every future room broadcast. Release its socket immediately.
            socket.transport.abort()
            return False
        except ConnectionClosed:
            return False

    async def broadcast(self, payload, exclude_id=None):
        await asyncio.gather(
            *(
                self.send_safe(client.socket, payload)
                for client_id, client in list(self.clients.items())
                if client_id != exclude_id
            ),
            return_exceptions=True,
        )

    async def _expire_connection(self, socket):
        await asyncio.sleep(self.config.max_connection_seconds)
        await socket.close(code=1008, reason="Reconnect with a fresh session")

    async def handle(self, socket):
        user_id = getattr(socket, "chat_user_id", None)
        if not user_id:
            await socket.close(code=1008, reason="Authentication required")
            return
        if len(self.clients) >= self.config.max_clients or sum(
            client.user_id == user_id for client in self.clients.values()
        ) >= self.config.max_connections_per_user:
            await socket.close(code=1013, reason="Connection limit reached")
            return
        client_id = uuid.uuid4().hex
        peers = list(self.clients)
        self.clients[client_id] = Client(socket, user_id)
        expiry = asyncio.create_task(self._expire_connection(socket))
        invalid_messages = 0
        try:
            await self.send_safe(socket, {"type": "welcome", "id": client_id, "peers": peers})
            await self.broadcast({"type": "peer-join", "id": client_id}, exclude_id=client_id)
            async for raw in socket:
                if not self._allow(self.message_times, user_id, self.config.messages_per_minute):
                    await socket.close(code=1008, reason="Message limit reached")
                    break
                try:
                    if not isinstance(raw, str):
                        raise ValueError("text frames required")
                    data = json.loads(raw)
                    if (
                        not isinstance(data, dict)
                        or set(data) != {"type", "text"}
                        or data["type"] != "chat"
                        or not isinstance(data["text"], str)
                        or not 1 <= len(data["text"].strip()) <= MAX_TEXT_CHARS
                    ):
                        raise ValueError("invalid message")
                except (json.JSONDecodeError, ValueError, TypeError, RecursionError):
                    invalid_messages += 1
                    await self.send_safe(socket, {"type": "error", "error": "invalid_message"})
                    if invalid_messages >= 5:
                        await socket.close(code=1008, reason="Too many invalid messages")
                        break
                    continue
                await self.broadcast({"type": "chat", "from": client_id, "text": data["text"].strip()})
        except ConnectionClosed:
            pass
        finally:
            expiry.cancel()
            await asyncio.gather(expiry, return_exceptions=True)
            self.clients.pop(client_id, None)
            await self.broadcast({"type": "peer-leave", "id": client_id})

    def serve(self, host=None, port=None):
        chat = self

        class BoundedConnection(ServerConnection):
            def connection_made(self, transport):
                # This runs before the HTTP/WebSocket handshake. Authenticated
                # client limits alone don't bound idle unauthenticated sockets.
                admitted = len(chat.connections) < (
                    chat.config.max_clients + chat.config.max_pending_handshakes
                )
                if not admitted:
                    # Initialize transport state for connection_lost, without
                    # starting an HTTP handshake task for an over-limit socket.
                    Connection.connection_made(self, transport)
                    transport.abort()
                    return
                chat.connections.add(self)
                super().connection_made(transport)

            def connection_lost(self, exc):
                chat.connections.discard(self)
                super().connection_lost(exc)

        return serve(
            self.handle,
            self.config.host if host is None else host,
            self.config.port if port is None else port,
            process_request=self.process_request,
            max_size=MAX_FRAME_BYTES,
            max_queue=8,
            write_limit=16_384,
            compression=None,
            open_timeout=5,
            close_timeout=2,
            server_header=None,
            logger=LOGGER,
            create_connection=BoundedConnection,
            backlog=self.config.max_clients,
        )


async def main():
    config = Config.from_env()
    chat = ChatServer(config)
    async with chat.serve():
        LOGGER.info("Authenticated text chat listening on port %s", config.port)
        await asyncio.Future()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    try:
        asyncio.run(main())
    except ValueError as exc:
        raise SystemExit(f"Invalid chat configuration: {exc}") from exc
