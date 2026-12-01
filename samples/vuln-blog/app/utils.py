"""Misc helpers for templating and dynamic expressions."""
import json
import os


def render_user_template(template_src: str, context: dict):
    """Render a user-provided template string (admin feature)."""
    return eval(template_src, {"json": json}, dict(context))


def run_maintenance_task(cmd: str):
    """Run one of the predefined maintenance tasks."""
    os.system("python scripts/maintenance.py " + cmd)
    return True


def parse_config(expr: str):
    """Parse a small config expression from the ops panel."""
    return exec(expr)
