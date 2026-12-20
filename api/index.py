"""Vercel serverless entrypoint.

Vercel's Python runtime serves the ASGI ``app`` defined here. Requests
arrive as /api/<route> (see vercel.json rewrites); the FastAPI routes
themselves are /auth, /rooms, /friends, so strip the /api prefix.
"""

import os
import sys

sys.path.insert(
    0,
    os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "backend",
    ),
)

from app.main import app as _fastapi_app  # noqa: E402


class StripApiPrefix:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") in ("http", "websocket"):
            path = scope.get("path", "")
            if path == "/api":
                scope = dict(scope, path="/")
            elif path.startswith("/api/"):
                scope = dict(scope, path=path[len("/api"):])
        await self.app(scope, receive, send)


app = StripApiPrefix(_fastapi_app)
