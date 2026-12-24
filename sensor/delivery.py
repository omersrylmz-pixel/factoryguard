"""Bounds and error policy shared by the persistent sensor delivery loop."""

from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from math import isfinite
import random


@dataclass(frozen=True)
class DeliveryLimits:
    queue_bytes: int = 256 * 1024**2
    queue_batches: int = 4096
    min_disk_free: int = 128 * 1024**2
    age_warning_seconds: int = 900
    retry_min_seconds: float = 2
    retry_max_seconds: float = 300
    quarantine_bytes: int = 64 * 1024**2
    quarantine_batches: int = 128
    send_interval_seconds: float = 0.25

    def __post_init__(self):
        if (not all(isfinite(value) for value in (self.retry_min_seconds, self.retry_max_seconds, self.send_interval_seconds))
                or min(self.queue_bytes, self.queue_batches, self.age_warning_seconds, self.retry_min_seconds,
                self.quarantine_bytes, self.quarantine_batches, self.send_interval_seconds) <= 0
                or self.min_disk_free < 0 or self.retry_max_seconds < self.retry_min_seconds):
            raise ValueError("Invalid sensor delivery limits")

    def retry_delay(self, attempt: int, retry_after: float | None) -> float:
        ceiling = min(self.retry_max_seconds, self.retry_min_seconds * 2 ** min(max(attempt - 1, 0), 30))
        return max(random.uniform(self.retry_min_seconds, ceiling), retry_after or 0)


def retry_after_seconds(value: str | None) -> float | None:
    if not value:
        return None
    try:
        if value.isascii() and value.isdecimal():
            return float(min(int(value), 10**9))
        return max(0, (parsedate_to_datetime(value).astimezone(timezone.utc) - datetime.now(timezone.utc)).total_seconds())
    except (ValueError, TypeError, OverflowError):
        return None


class CollectionPaused(RuntimeError):
    """A stable local error category that can be exposed safely."""
