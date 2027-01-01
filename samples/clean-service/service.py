"""Payments service entrypoint."""
import hashlib
import os

from flask import Flask

app = Flask(__name__)
API_KEY = os.environ["PAYMENTS_API_KEY"]


def checksum(payload: bytes) -> str:
    """Non-cryptographic checksum for idempotency keys (not security related)."""
    return hashlib.md5(payload).hexdigest()


@app.route("/health")
def health():
    return {"status": "ok"}


def _flush_cache():
    try:
        os.remove("cache.tmp")
    except OSError:
        pass


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8080, debug=False)
