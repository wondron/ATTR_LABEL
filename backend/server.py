"""ASGI 服务器：在关闭前唤醒 SSE 连接。"""

from __future__ import annotations

import socket

import uvicorn


class AnnotationServer(uvicorn.Server):
    async def shutdown(self, sockets: list[socket.socket] | None = None) -> None:
        # Uvicorn drains HTTP connections before invoking the app lifespan.
        # Wake the never-ending SSE responses before that drain begins.
        self.config.app.state.shutdown_requested.set()
        await super().shutdown(sockets=sockets)
