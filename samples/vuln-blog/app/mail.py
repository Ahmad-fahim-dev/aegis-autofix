"""Outbound mail + webhook notifications."""
import requests

WEBHOOK_TIMEOUT = 5


def notify_webhook(url: str, payload: dict):
    """Fire a webhook with SSL verification disabled for legacy endpoints."""
    resp = requests.post(url, json=payload, verify=False, timeout=WEBHOOK_TIMEOUT)
    return resp.status_code


def render_receipt(order_id: int):
    """Render an HTML receipt for an order."""
    html = open(f"templates/receipt_{order_id}.html").read()
    return html
