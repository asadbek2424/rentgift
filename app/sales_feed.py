"""«✅ Yangi savdo» posts in the sales channel (SALES_CHANNEL, e.g. @lord_otziflar).

Every paid gift / username / number rental and every Stars / Premium purchase is announced there:

    ✅ Yangi savdo

    🎁 Xizmat: Gift ijarasi — Ice Cream #174741
    📦 Muddat: 7 kun
    💰 Narx: 5 237 so'm
    👤 Xaridor: @username
    🕐 03.12.2026 15:06

    🤖 Buyurtma: @arenda_giftbot

The bot must be an admin of the channel with the right to post. A failure is only logged: a sale is never held
back because the channel post did not go through.
"""

from __future__ import annotations

import html
import logging
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from .context import AppContext
from .db import Session, User

log = logging.getLogger(__name__)
TZ = ZoneInfo("Asia/Tashkent")


def _money(amount: int) -> str:
    return f"{int(amount):,}".replace(",", " ") + " so'm"


async def _buyer(user_id: int) -> str:
    async with Session() as session:
        user = await session.get(User, user_id)
    if user and user.username:
        return "@" + user.username
    name = (user.first_name if user else "") or "Mijoz"
    return html.escape(name[:1] + "***")          # no username: don't print the full name


def _chat(ctx: AppContext) -> str | None:
    raw = (getattr(ctx.settings, "sales_channel", "") or "").strip()
    if not raw or ctx.bot is None:
        return None
    if raw.lstrip("-").isdigit():
        return raw
    return "@" + raw.lstrip("@").split("/")[-1]


async def post(ctx: AppContext, *, icon: str, service: str, line2: str, price: int, user_id: int,
               when: datetime | None = None, anonymous: bool = False) -> None:
    chat = _chat(ctx)
    if chat is None:
        return
    when = (when or datetime.now(timezone.utc)).astimezone(TZ)
    bot = f"@{ctx.bot_username}" if ctx.bot_username else ""
    text = (f"✅ <b>Yangi savdo</b>\n\n"
            f"{icon} Xizmat: {html.escape(service)}\n"
            f"📦 {html.escape(line2)}\n"
            f"💰 Narx: {_money(price)}\n"
            f"👤 Xaridor: {'anonim' if anonymous else await _buyer(user_id)}\n"
            f"🕐 {when:%d.%m.%Y %H:%M}"
            + (f"\n\n🤖 Buyurtma: {bot}" if bot else ""))
    try:
        await ctx.bot.send_message(chat, text, disable_web_page_preview=True)
    except Exception as exc:  # noqa: BLE001 — the sale itself is already done
        log.warning("Sales channel post to %s failed: %s", chat, exc)


async def order_paid(ctx: AppContext, order) -> None:
    category = order.category or "gift"
    if category == "username":
        icon, service = "👤", f"Username ijarasi — {order.nft_name}"
    elif category == "number":
        icon, service = "📞", "Anonim raqam ijarasi"
    else:
        icon, service = "🎁", f"Gift ijarasi — {order.nft_name}"
    if (order.kind or "rent") == "extend":
        service += " (uzaytirish)"
    await post(ctx, icon=icon, service=service, line2=f"Muddat: {order.days} kun", price=int(order.amount_uzs),
               user_id=order.user_id)


async def purchase_done(ctx: AppContext, purchase) -> None:
    anonymous = False
    if purchase.kind == "tggift":
        import json as _json
        meta = (_json.loads(purchase.tx_json or "{}") or {}) if getattr(purchase, "tx_json", "") else {}
        emoji, anonymous = meta.get("emoji", "🎁"), bool(meta.get("anonymous", False))
        icon, service, line2 = "🎁", f"Telegram gift {emoji}", f"Narxi: {int(purchase.quantity)} ⭐"
    elif purchase.kind == "stars":
        icon, service = "⭐", "Telegram Stars"
        line2 = f"Miqdor: {int(purchase.quantity):,} ta".replace(",", " ")
    else:
        icon, service, line2 = "💎", "Telegram Premium", f"Muddat: {purchase.quantity} oy"
    await post(ctx, icon=icon, service=service, line2=line2, price=int(purchase.price_uzs), user_id=purchase.user_id,
               anonymous=anonymous)
