"""Telegram's own (regular, non-NFT) gifts — 🧸 15 ⭐, 💎 100 ⭐ … — shown in the Mini App and sold by the admin.

The list comes from the Bot API (``getAvailableGifts``), so prices and new gifts follow Telegram. Each gift's
sticker is an animated .tgs (gzip-compressed Lottie JSON): the server downloads it once through the bot, unpacks
it and serves the JSON, which the Mini App plays with lottie (like the NFT gift animations). The customer buys a
gift by writing to the admin (MANUAL_ADMIN_USERNAME) with a ready message.
"""

from __future__ import annotations

import gzip
import io
import logging
import time

from .context import AppContext

log = logging.getLogger(__name__)
TTL = 3600
_list: dict = {"at": 0.0, "items": [], "stickers": {}}
_files: dict[str, tuple[str, bytes]] = {}          # gift id → (media type, bytes); animations and thumbnails

# demo / no bot: the familiar set, emoji only
DEMO = [("💝", 15), ("🧸", 15), ("🎁", 25), ("🌹", 25), ("🎂", 50), ("💐", 50), ("🚀", 50), ("🍾", 50),
        ("🏆", 100), ("💍", 100), ("💎", 100)]


async def gifts(ctx: AppContext) -> list[dict]:
    if _list["items"] and time.time() - _list["at"] < TTL:
        return _list["items"]
    if ctx.bot is None:
        items = [{"id": f"demo{i}", "stars": s, "emoji": e, "anim": False, "thumb": False} for i, (e, s) in enumerate(DEMO)]
        _list.update(at=time.time(), items=items)
        return items
    try:
        result = await ctx.bot.get_available_gifts()
    except Exception as exc:  # noqa: BLE001
        log.warning("getAvailableGifts failed: %s", exc)
        return _list["items"]
    items, stickers = [], {}
    for g in result.gifts:
        if g.remaining_count == 0:                   # limited and sold out
            continue
        st = g.sticker
        stickers[g.id] = st
        items.append({"id": g.id, "stars": int(g.star_count), "emoji": st.emoji or "🎁",
                      "anim": bool(st.is_animated), "thumb": bool(st.thumbnail),
                      "limited": g.total_count is not None, "left": g.remaining_count})
    items.sort(key=lambda x: (x["stars"], x["id"]))
    _list.update(at=time.time(), items=items, stickers=stickers)
    return items


async def per_star_uzs(ctx: AppContext) -> float | None:
    """So'm per star from the cheapest-per-star Stars pack (what the shop charges for Stars anyway)."""
    from .purchases import stars_info
    try:
        packs = (await stars_info(ctx)).get("packs") or []
    except Exception:  # noqa: BLE001
        return None
    rates = [p["price_uzs"] / p["quantity"] for p in packs if p.get("quantity")]
    return min(rates) if rates else None


def price_for(stars: int, per_star: float | None) -> int | None:
    if not per_star:
        return None
    return int(-(-int(stars) * per_star // 100) * 100)          # rounded up to 100 so'm


async def find(ctx: AppContext, gift_id: str) -> dict | None:
    return next((g for g in await gifts(ctx) if g["id"] == gift_id), None)


async def send(ctx: AppContext, gift_id: str, user_id: int, text: str = "") -> None:
    """The bot sends the gift from its own Stars balance (Bot API sendGift), with an optional comment (≤128).
    Raises when it can't."""
    if ctx.bot is None:
        raise RuntimeError("no bot")
    if text:
        await ctx.bot.send_gift(gift_id=gift_id, user_id=user_id, text=text[:128], text_parse_mode=None)
    else:
        await ctx.bot.send_gift(gift_id=gift_id, user_id=user_id)


def clean_comment(text: str) -> str:
    """Gift comment: one paragraph, no control characters, at most 128 characters (Telegram's limit)."""
    text = "".join(c for c in str(text or "") if c == "\n" or c >= " ")
    return " ".join(text.split())[:128]


def gift_text(comment: str, anonymous: bool, buyer: str) -> str:
    """What goes with a bot-sent gift: the comment, prefixed with the buyer when he doesn't want to be anonymous
    (a bot-sent gift always shows the bot as the sender)."""
    if anonymous or not buyer:
        return comment[:128]
    head = f"{buyer}: " if comment else f"{buyer} dan sovg'a 🎁"
    return (head + comment)[:128]


async def _download(ctx: AppContext, file_id: str) -> bytes:
    file = await ctx.bot.get_file(file_id)
    buf = io.BytesIO()
    await ctx.bot.download_file(file.file_path, buf)
    return buf.getvalue()


async def media(ctx: AppContext, gift_id: str, kind: str) -> tuple[str, bytes] | None:
    """kind "anim" → Lottie JSON of the animated sticker; "thumb" → its small static picture."""
    key = f"{kind}:{gift_id}"
    if key in _files:
        return _files[key]
    if ctx.bot is None:
        return None
    if gift_id not in _list["stickers"]:
        await gifts(ctx)
    st = _list["stickers"].get(gift_id)
    if st is None:
        return None
    try:
        if kind == "anim":
            if not st.is_animated:
                return None
            raw = await _download(ctx, st.file_id)
            data = ("application/json", gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        else:
            if not st.thumbnail:
                return None
            data = ("image/webp", await _download(ctx, st.thumbnail.file_id))
    except Exception as exc:  # noqa: BLE001 — decoration only: the emoji is shown instead
        log.info("Gift %s %s unavailable: %s", gift_id, kind, exc)
        return None
    _files[key] = data
    return data
