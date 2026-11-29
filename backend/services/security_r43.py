"""Bounded, server-side HTTP safeguards. No credential or request-body logging."""
import logging
import os
import time
from collections import OrderedDict, deque
from threading import Lock
from starlette.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException

LOG = logging.getLogger('myraa.security')
MAX_BODY = 96 * 1024 * 1024  # preserves existing 8 x 10 MB gallery batch
SAFE = {'GET', 'HEAD', 'OPTIONS'}
_buckets = OrderedDict()
_lock = Lock()


def exchange_allowed(key, now=None):
    """Bounded per-process exchange limiter, not a distributed WAF."""
    now = time.monotonic() if now is None else now
    with _lock:
        bucket = _buckets.setdefault(key, deque())
        while bucket and now - bucket[0] >= 60:
            bucket.popleft()
        _buckets.move_to_end(key)
        while len(_buckets) > 4096:
            _buckets.popitem(last=False)
        if len(bucket) >= 30:
            return False
        bucket.append(now)
        return True


class SecurityEnvelope:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        path = scope.get('path', '')
        method = scope['method']
        private = path.startswith(('/api/', '/static/product_images/'))
        async def secured_send(message):
            if message['type'] == 'http.response.start':
                h = MutableHeaders(scope=message)
                h['X-Content-Type-Options'] = 'nosniff'
                h['X-Frame-Options'] = 'SAMEORIGIN'  # Factory Studio is same-origin iframe
                h['Referrer-Policy'] = 'strict-origin-when-cross-origin'
                h['Permissions-Policy'] = 'geolocation=(), payment=(), usb=()'
                if scope.get('scheme') == 'https' or os.getenv('RAILWAY_ENVIRONMENT'):
                    h['Strict-Transport-Security'] = 'max-age=31536000'
                if private:
                    h['Cache-Control'] = 'private, no-store'
                if private and method not in SAFE:
                    # Do not log raw URLs, query strings, payloads, cookies or account IDs.
                    LOG.info('mutation method=%s status=%s', method, message['status'])
            await send(message)
        async def reject(status, detail):
            await JSONResponse({'detail': detail}, status_code=status)(scope, receive, secured_send)
        if private and method not in SAFE:
            if headers.get('sec-fetch-site', '').lower() == 'cross-site':
                return await reject(403, 'Cross-site mutation rejected')
            length = headers.get('content-length')
            if length is not None:
                if not length.isascii() or not length.isdecimal() or len(length) > 12:
                    return await reject(400, 'Invalid content length')
                if int(length) > MAX_BODY:
                    return await reject(413, 'Request too large')
            if path == '/api/clerk/exchange':
                # ASGI client address only; no direct trust in arbitrary forwarded headers.
                peer = scope.get('client') or ('unknown', 0)
                if not exchange_allowed(peer[0]):
                    return await reject(429, 'Too many sign-in exchanges; retry in a minute')
        total = 0
        async def bounded_receive():
            nonlocal total
            msg = await receive()
            if private and msg['type'] == 'http.request':
                total += len(msg.get('body', b''))
                if total > MAX_BODY:
                    raise HTTPException(413, 'Request too large')
            return msg
        await self.app(scope, bounded_receive, secured_send)
