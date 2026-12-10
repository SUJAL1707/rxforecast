"""In-memory dataset storage: built-in samples, expiring uploads and an LRU cache for forecasts.

Nothing here touches the filesystem except loading the fixed sample files at startup. Uploaded
data lives only in process memory and is dropped after its TTL.
"""

from __future__ import annotations

import secrets
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Generic, Hashable, Optional, TypeVar

import pandas as pd

from .forecasting.benchmark import HORIZONS, SAMPLE_FILES, load_dataset
from .forecasting.frequency import Frequency

SAMPLE_PREFIX = "sample-"


@dataclass(frozen=True)
class Dataset:
    dataset_id: str
    source: str  # "sample" | "upload"
    name: str
    frequency: Frequency
    frame: pd.DataFrame  # DatetimeIndex named "datum", one float64 column per category
    expires_at: Optional[datetime] = None
    precomputed_horizon: Optional[int] = None


def sample_id(freq: Frequency) -> str:
    return f"{SAMPLE_PREFIX}{freq}"


def load_samples(data_dir: Path) -> dict[str, Dataset]:
    """Load the built-in sample files exactly as the benchmark did (partial periods dropped), so
    the data matches the precomputed forecasts. File names come from a fixed allowlist."""
    samples: dict[str, Dataset] = {}
    for freq, filename in SAMPLE_FILES.items():
        frame, _dropped = load_dataset(data_dir, freq)
        samples[sample_id(freq)] = Dataset(
            dataset_id=sample_id(freq),
            source="sample",
            name=f"Sample {freq} sales ({filename})",
            frequency=freq,
            frame=frame,
            precomputed_horizon=HORIZONS[freq],
        )
    return samples


class UploadStore:
    """Uploaded datasets keyed by a random id, each expiring ``ttl_seconds`` after upload.

    At most ``capacity`` datasets are kept; when full, the one closest to expiry is dropped.
    ``on_remove`` is called with the id of every dataset that expires or is evicted.
    """

    def __init__(
        self,
        ttl_seconds: int,
        capacity: int,
        on_remove: Callable[[str], None] = lambda _id: None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.ttl_seconds = ttl_seconds
        self.capacity = capacity
        self._on_remove = on_remove
        self._clock = clock
        self._items: dict[str, tuple[float, Dataset]] = {}
        self._lock = threading.Lock()

    def _purge_expired(self) -> list[str]:
        now = self._clock()
        expired = [k for k, (deadline, _) in self._items.items() if deadline <= now]
        for k in expired:
            del self._items[k]
        return expired

    def add(self, name: str, frequency: Frequency, frame: pd.DataFrame) -> Dataset:
        dataset_id = secrets.token_urlsafe(16)  # 22 chars from [A-Za-z0-9_-]
        expires_at = datetime.now(timezone.utc) + timedelta(seconds=self.ttl_seconds)
        dataset = Dataset(dataset_id, "upload", name, frequency, frame, expires_at=expires_at)
        with self._lock:
            removed = self._purge_expired()
            while len(self._items) >= self.capacity:
                oldest = min(self._items, key=lambda k: self._items[k][0])
                del self._items[oldest]
                removed.append(oldest)
            self._items[dataset_id] = (self._clock() + self.ttl_seconds, dataset)
        for k in removed:
            self._on_remove(k)
        return dataset

    def get(self, dataset_id: str) -> Optional[Dataset]:
        with self._lock:
            removed = self._purge_expired()
            item = self._items.get(dataset_id)
        for k in removed:
            self._on_remove(k)
        return item[1] if item else None

    def __len__(self) -> int:
        with self._lock:
            return len(self._items)


K = TypeVar("K", bound=Hashable)
V = TypeVar("V")


class LRUCache(Generic[K, V]):
    """Thread-safe LRU cache. Keys are tuples whose first element is the dataset id."""

    def __init__(self, capacity: int) -> None:
        self.capacity = capacity
        self._data: OrderedDict[K, V] = OrderedDict()
        self._lock = threading.Lock()

    def get(self, key: K) -> Optional[V]:
        with self._lock:
            if key not in self._data:
                return None
            self._data.move_to_end(key)
            return self._data[key]

    def put(self, key: K, value: V) -> None:
        with self._lock:
            self._data[key] = value
            self._data.move_to_end(key)
            while len(self._data) > self.capacity:
                self._data.popitem(last=False)

    def drop_dataset(self, dataset_id: str) -> None:
        with self._lock:
            for key in [k for k in self._data if isinstance(k, tuple) and k and k[0] == dataset_id]:
                del self._data[key]

    def __len__(self) -> int:
        with self._lock:
            return len(self._data)
