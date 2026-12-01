"""Offline pytest suite for the vuln-blog fixture.

Runs with no third-party dependencies (stdlib + pytest only) so the AEGIS
sandbox verification gate can execute it inside the isolated, credential-free
environment. Flask-dependent route tests belong to the deployment environment.
"""
import json
import time

import pytest

from app.analytics import count_by_name, track_event
from app.auth import SESSION_TTL, check_token, generate_session_token, hash_password, is_admin


def test_track_event_parses_json():
    assert track_event('{"name": "login"}') == {"name": "login"}


def test_track_event_raises_on_malformed_payload():
    # the documented unhandled-exception path: malformed payloads raise
    with pytest.raises(json.JSONDecodeError):
        track_event("{not json")


def test_count_by_name():
    events = [{"name": "login"}, {"name": "logout"}, {"name": "login"}]
    assert count_by_name(events, "login") == 2
    assert count_by_name(events, "signup") == 0


def test_hash_password_is_deterministic():
    assert hash_password("hunter2") == hash_password("hunter2")


def test_session_token_shape():
    token = generate_session_token()
    assert len(token) == 32
    assert token.isalnum()


def test_check_token_ttl():
    now = time.time()
    assert check_token("t", now)
    assert not check_token("t", now - SESSION_TTL - 1)


def test_is_admin_whitelist():
    assert is_admin(1)
    assert is_admin(42)
    assert not is_admin(2)
