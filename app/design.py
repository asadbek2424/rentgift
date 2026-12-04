"""Mini App design (season theme), chosen in the admin panel «Dizaynlar».

``auto`` (default): by the date in Tashkent — December–February winter, March–May spring, June–August summer,
September–November the usual design.
An admin can also apply one design by hand (``winter`` / ``spring`` / ``summer`` / ``off``); it then stays until they switch
back to ``auto``. The resolved design is written into index.html as ``window.__design`` (read by webapp/js/snow.js).
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

from .db import Session, get_setting, set_setting

KEY = "design_mode"
MODES = ("auto", "winter", "spring", "summer", "off")
TASHKENT = timezone(timedelta(hours=5))
DESIGNS = [
    {"id": "winter", "name": "Qishki dizayn", "period": "1-dekabr — 28-fevral",
     "preview": "/static/img/winter/app-icon.webp", "colors": ["#071230", "#2b8cff", "#e8f2ff"]},
    {"id": "spring", "name": "Bahorgi dizayn", "period": "1-mart — 31-may",
     "preview": "/static/img/spring/app-icon.webp", "colors": ["#06170c", "#34c224", "#ff8fb8"]},
    {"id": "summer", "name": "Yozgi dizayn", "period": "1-iyun — 31-avgust",
     "preview": "/static/img/summer/app-icon.webp", "colors": ["#04141b", "#2fcf45", "#1fbad6"]},
    {"id": "off", "name": "Oddiy dizayn", "period": "1-sentabr — 30-noyabr",
     "preview": "/static/img/icon.png", "colors": ["#0b0f16", "#2b8cff", "#ffffff"]},
]

_cache: tuple[str, float] | None = None
TTL = 20.0   # other app processes pick up a change within this many seconds


def by_date(now: datetime | None = None) -> str:
    m = (now or datetime.now(TASHKENT)).astimezone(TASHKENT).month
    if m in (12, 1, 2):
        return "winter"
    if m in (3, 4, 5):
        return "spring"
    if m in (6, 7, 8):
        return "summer"
    return "off"


def resolve(mode: str, now: datetime | None = None) -> str:
    return by_date(now) if mode not in ("winter", "spring", "summer", "off") else mode


async def get_mode() -> str:
    global _cache
    if _cache and time.monotonic() - _cache[1] < TTL:
        return _cache[0]
    try:
        async with Session() as session:
            mode = await get_setting(session, KEY, "auto") or "auto"
    except Exception:   # the page must open even if the database hiccups
        mode = _cache[0] if _cache else "auto"
    if mode not in MODES:
        mode = "auto"
    _cache = (mode, time.monotonic())
    return mode


async def set_mode(mode: str) -> None:
    global _cache
    if mode not in MODES:
        raise ValueError(mode)
    async with Session() as session:
        await set_setting(session, KEY, mode)
    _cache = (mode, time.monotonic())


async def current() -> str:
    return resolve(await get_mode())


async def describe() -> dict:
    mode = await get_mode()
    return {"mode": mode, "active": resolve(mode), "by_date": by_date(), "designs": DESIGNS}
