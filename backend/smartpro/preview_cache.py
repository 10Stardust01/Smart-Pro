"""Small process-local cache of rendered, previously verified PDF pages.

Callers must still authorize and verify the current stored PDF on every request.
No browser/shared cache, disk persistence or document identifiers in telemetry.
"""
from collections import OrderedDict
from threading import Lock
from time import monotonic


class PreviewCache:
    def __init__(self, max_bytes=8*1024*1024, max_entries=16, ttl=120, clock=monotonic):
        self.max_bytes = max_bytes
        self.max_entries = max_entries
        self.ttl = ttl
        self.clock = clock
        self.entries = OrderedDict()
        self.bytes = 0
        self.lock = Lock()

    def _remove(self, key):
        _, _, image = self.entries.pop(key)
        self.bytes -= len(image)

    def _expire(self, now):
        for key, (expires, _, _) in list(self.entries.items()):
            if expires <= now:
                self._remove(key)

    def get(self, key):
        with self.lock:
            self._expire(self.clock())
            if key not in self.entries:
                return None
            _, pages, image = self.entries[key]
            self.entries.move_to_end(key)
            return pages, image

    def put(self, key, pages, image):
        if len(image) > self.max_bytes or not self.max_entries:
            return
        with self.lock:
            now = self.clock()
            self._expire(now)
            if key in self.entries:
                self._remove(key)
            while self.entries and (self.bytes + len(image) > self.max_bytes or len(self.entries) >= self.max_entries):
                self._remove(next(iter(self.entries)))
            self.entries[key] = (now+self.ttl, pages, image)
            self.bytes += len(image)


preview_cache = PreviewCache()
