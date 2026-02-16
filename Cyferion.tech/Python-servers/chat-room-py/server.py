import asyncio
import json
import uuid

import websockets

clients = {}


async def send_safe(ws, payload):
    try:
        await ws.send(json.dumps(payload))
    except Exception:
        pass


async def broadcast(payload, exclude_id=None):
    if not clients:
        return
    msg = json.dumps(payload)
    tasks = []
    for cid, ws in clients.items():
        if exclude_id and cid == exclude_id:
            continue
        tasks.append(ws.send(msg))
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


async def handle(ws):
    client_id = uuid.uuid4().hex
    clients[client_id] = ws

    await send_safe(ws, {
        "type": "welcome",
        "id": client_id,
        "peers": [cid for cid in clients.keys() if cid != client_id],
    })
    await broadcast({"type": "peer-join", "id": client_id}, exclude_id=client_id)

    try:
        async for raw in ws:
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                data = {"type": "chat", "text": str(raw)}

            msg_type = data.get("type")

            if msg_type == "chat":
                text = str(data.get("text", ""))
                if text:
                    await broadcast({"type": "chat", "from": client_id, "text": text})
                continue

            if msg_type in {"offer", "answer", "ice"}:
                target_id = data.get("to")
                if target_id and target_id in clients:
                    forward = dict(data)
                    forward["from"] = client_id
                    await send_safe(clients[target_id], forward)
                continue
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        clients.pop(client_id, None)
        await broadcast({"type": "peer-leave", "id": client_id})


async def main():
    async with websockets.serve(handle, "0.0.0.0", 6789):
        print("Server running at ws://localhost:6789")
        await asyncio.Future()  # Run forever


if __name__ == "__main__":
    asyncio.run(main())
