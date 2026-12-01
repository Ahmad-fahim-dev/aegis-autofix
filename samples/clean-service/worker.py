"""Queue worker."""
import json
import logging

log = logging.getLogger("worker")


def handle_job(raw: bytes):
    try:
        job = json.loads(raw)
    except ValueError:
        log.warning("bad job payload")
        return None
    return job
