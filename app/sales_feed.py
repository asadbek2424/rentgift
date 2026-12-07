"""Sale posts in the sales channel (SALES_CHANNEL, e.g. @lord_otziflar).

Every paid gift / username / number rental and every Stars / Premium purchase is announced there:

    💎 RentaGift 🎁
    ⏳ Ijara xaridi #74

    ┃ 🆔 Foydalanuvchi ID: 6850166021
    ┃ 🔗 Username: @username

    ┃ 🎁 Ijara: Heart Locket #139          (links to t.me/nft/HeartLocket-139)
    ┃ 📅 Muddat: 2 kun
    ┃ 💰 To'lagani: 37 100 so'm
    ┃ 📦 Holati: ✅ Ijara tasdiqlandi

    [ Ijaraga olish ]                       (URL button that opens the bot / Mini App)

The bot must be an admin of the channel with the right to post. A failure is only logged: a sale is never held
back because the channel post did not go through.
"""

from __future__ import annotations

import html
import logging
import re

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .context import AppContext
from .db import Session, User

log = logging.getLogger(__name__)


def _money(amount: int) -> str:
    return f"{int(amount):,}".replace(",", " ") + " so'm"


async def _buyer(user_id: int) -> str:
    async with Session() as session:
        user = await session.get(User, user_id)
    if user and user.username:
        return "@" + user.username
    name = (user.first_name if user else "") or "Mijoz"
    return html.escape(name[:1] + "***")          # no username: don't print the full name


def _nft_link(name: str) -> str:
    """«Heart Locket #139» → t.me/nft/HeartLocket-139 (empty when the name has no number)."""
    collection, _, number = (name or "").rpartition(" #")
    key = re.sub(r"[^A-Za-z0-9]", "", collection)
    return f"https://t.me/nft/{key}-{number}" if key and number.isdigit() else ""


def _button(ctx: AppContext, text: str) -> InlineKeyboardMarkup | None:
    if not ctx.bot_username:
        return None
    # channels can't carry web_app buttons: a t.me link opens the Mini App (Main Mini App) or the bot chat
    url = f"https://t.me/{ctx.bot_username}?" + ("startapp" if ctx.bot_main_app else "start=channel")
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text=text, url=url)]])


def _chat(ctx: AppContext) -> str | None:
    raw = (getattr(ctx.settings, "sales_channel", "") or "").strip()
    if not raw or ctx.bot is None:
        return None
    if raw.lstrip("-").isdigit():
        return raw
    return "@" + raw.lstrip("@").split("/")[-1]


async def post(ctx: AppContext, *, title: str, item: str, lines: list[str], price: int, user_id: int,
               status: str, button: str, anonymous: bool = False) -> None:
    """`item` and `lines` are ready HTML (escaped by the caller)."""
    chat = _chat(ctx)
    if chat is None:
        return
    brand = html.escape(getattr(ctx.settings, "app_name", "") or "RentaGift")
    who = (f"🆔 <b>Foydalanuvchi ID:</b> anonim" if anonymous
           else f"🆔 <b>Foydalanuvchi ID:</b> <code>{user_id}</code>\n🔗 <b>Username:</b> {await _buyer(user_id)}")
    body = "\n".join([item, *lines, f"💰 <b>To'lagani:</b> {_money(price)}", f"📦 <b>Holati:</b> {status}"])
    text = (f"💎 <b>{brand}</b> 🎁\n{title}\n\n"
            f"<blockquote>{who}</blockquote>\n\n<blockquote>{body}</blockquote>")
    try:
        await ctx.bot.send_message(chat, text, disable_web_page_preview=True, reply_markup=_button(ctx, button))
    except Exception as exc:  # noqa: BLE001 — the sale itself is already done
        log.warning("Sales channel post to %s failed: %s", chat, exc)


async def _order_price(ctx: AppContext, order) -> int:
    """Shown price: the root owner rents without markup and service fee, the channel shows the usual price."""
    from decimal import Decimal
    from .config import is_root_owner
    from .pricing import pricing_config, round_up
    amount = int(order.amount_uzs)
    if not is_root_owner(order.user_id):
        return amount
    try:
        config = (await pricing_config(ctx.rates)).for_category(getattr(order, "category", None))
    except Exception:  # noqa: BLE001 — no rate: show what was paid
        return amount
    return round_up(Decimal(amount) * (1 + config.markup_percent / 100), config.round_to) + int(config.service_fee)


async def order_paid(ctx: AppContext, order) -> None:
    category = order.category or "gift"
    name = html.escape(order.nft_name or "")
    if category == "username":
        item = f"👤 <b>Ijara:</b> {name}"
    elif category == "number":
        item = f"📞 <b>Ijara:</b> Anonim raqam {name}".rstrip()
    else:
        link = _nft_link(order.nft_name)
        item = f"🎁 <b>Ijara:</b> " + (f'<a href="{link}">{name}</a>' if link else name)
    extend = (order.kind or "rent") == "extend"
    await post(ctx, title=f"⏳ <b>{'Ijara uzaytirildi' if extend else 'Ijara xaridi'} #{order.id}</b>", item=item,
               lines=[f"📅 <b>Muddat:</b> {order.days} kun"], price=await _order_price(ctx, order), user_id=order.user_id,
               status="✅ " + ("Ijara uzaytirildi" if extend else "Ijara tasdiqlandi"), button="Ijaraga olish")


async def purchase_done(ctx: AppContext, purchase) -> None:
    anonymous = False
    if purchase.kind == "tggift":
        import json as _json
        meta = (_json.loads(purchase.tx_json or "{}") or {}) if getattr(purchase, "tx_json", "") else {}
        emoji, anonymous = meta.get("emoji", "🎁"), bool(meta.get("anonymous", False))
        title, item = "🎁 <b>Gift xaridi", f"🎁 <b>Gift:</b> Telegram gift {html.escape(emoji)}"
        lines = [f"⭐ <b>Narxi:</b> {int(purchase.quantity)} Stars"]
    elif purchase.kind == "stars":
        title, item = "⭐ <b>Stars xaridi", "⭐ <b>Xizmat:</b> Telegram Stars"
        lines = [f"🔢 <b>Miqdor:</b> " + f"{int(purchase.quantity):,} ta".replace(",", " ")]
    else:
        title, item = "💎 <b>Premium xaridi", "💎 <b>Xizmat:</b> Telegram Premium"
        lines = [f"📅 <b>Muddat:</b> {purchase.quantity} oy"]
    from .purchases import public_price
    await post(ctx, title=f"{title} #{purchase.id}</b>", item=item, lines=lines, price=await public_price(ctx, purchase),
               user_id=purchase.user_id, status="✅ Yetkazildi", button="Xarid qilish", anonymous=anonymous)
