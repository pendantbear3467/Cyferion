# OpenAI / Terra

This folder is reserved for **Terra**, the Cyferion website chatbot.

You mentioned Terra’s code currently lives separately (PyCharm). When you’re ready, the cleanest integration path is usually:

1. Run Terra as its own service (Python) with an HTTP API.
2. Have `projects/cyferion/api` call Terra’s API.
3. Keep chat UI (`projects/cyferion/web`) dumb: it talks to the Cyferion API, not directly to Terra.

When you want, tell me Terra’s API contract (endpoints + auth), and I’ll wire it into this repo.
