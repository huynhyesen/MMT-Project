from collections import deque
from time import monotonic
from uuid import uuid4


class UsageQueue:
    def __init__(self, clock=monotonic):
        self.clock = clock
        self.samples = deque()

    def add(self, app_name, seconds):
        self.samples.append((self.clock(), str(uuid4()), app_name, seconds))

    def flush(self, send, *, limit=12):
        """Keep the same event ID until delivery succeeds."""
        for _ in range(limit):
            if not self.samples:
                return
            observed, event_id, app, seconds = self.samples[0]
            age_ms = int((self.clock() - observed) * 1000)
            if age_ms <= 604_800_000 and not send({
                "event_id": event_id, "age_seconds": age_ms // 1000, "age_ms": age_ms,
                "app_name": app, "duration_seconds": seconds,
            }):
                return
            self.samples.popleft()

    def __bool__(self):
        return bool(self.samples)
