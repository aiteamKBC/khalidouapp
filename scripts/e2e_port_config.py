"""Validated loopback fixture ports; never reads a production .env."""
import os
import re


def port_layout(raw=None):
    raw = os.environ.get("KHALIDUO_E2E_PORT_OFFSET", "0") if raw is None else raw
    if not re.fullmatch(r"\d{1,4}", raw) or int(raw) > 5000:
        raise ValueError("KHALIDUO_E2E_PORT_OFFSET must be an integer from 0 to 5000")
    offset = int(raw)
    return {"offset": offset, "db": 55432 + offset, "api": 8010 + offset,
            "proxy": 8011 + offset, "web": 5175 + offset}
