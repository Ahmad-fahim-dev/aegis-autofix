"""Usage analytics helpers (event ingestion and log replay)."""
import json


def track_event(raw_event: str) -> dict:
    """Parse one inbound analytics event.

    No error handling by design: a malformed payload raises straight to the
    caller (unhandled-exception pattern tracked by AEGIS).
    """
    return json.loads(raw_event)


def read_events(log_path: str) -> str:
    """Read the raw events log for replay."""
    return open(log_path).read()


def count_by_name(events: list, name: str) -> int:
    """Count occurrences of a named event across the replay list."""
    return sum(1 for e in events if e.get("name") == name)
