"""Sends order notifications to customers and admins in their own language."""

from __future__ import annotations

import html
import logging

from aiogram import Bot
from aiogram.exceptions import TelegramAPIError, TelegramForbiddenError
from aiogram.types import BufferedInputFile, InlineKeyboardButton, InlineKeyboardMarkup

from ..config import get_settings
from ..db import Order, Session, User, aware, utcnow
from ..extras import add_notice
from ..i18n import t
from ..ton import ton_text
from .common import admin_button, fmt_dt, fmt_left, fmt_sum, markup, user_lang, webapp_button

log = logging.getLogger(__name__)


def admin_buttons(order: Order, preset: str | None, lang: str) -> InlineKeyboardMarkup | None:
    settings = get_settings()
    hot = settings.wallet_mode == "hot" and bool(settings.hot_wallet_mnemonic)
    cb = lambda key, action: InlineKeyboardButton(text=t(lang, f"admin.{key}"), callback_data=f"a:{action}:{order.id}")
    if preset == "review":
        return markup([cb("btn_confirm", "confirm"), cb("btn_reject", "reject")], [cb("btn_cancel", "cancel")])
    if preset in ("paid", "sign"):
        if hot:
            sign = cb("btn_rent" if preset == "paid" else "btn_sign", "sign")
        else:
            sign = admin_button(t(lang, "admin.btn_rent" if preset == "paid" else "admin.btn_sign"), order=order.id)
        return markup([sign], [cb("btn_cancel", "cancel")] if preset == "paid" else [])
    if preset == "late":
        return markup([cb("btn_late_confirm", "latepay")], [cb("btn_refunded", "refund")])
    if preset == "failed":
        return markup([cb("btn_retry", "retry"), cb("btn_refunded", "refund")],
                      [cb("btn_tobalance", "tobalance"), cb("btn_cancel", "cancel")])
    return None


class BotNotifier:
    def __init__(self, bot: Bot) -> None:
        self.bot = bot

    async def _send(self, chat_id: int, text: str, keyboard=None) -> None:
        try:
            await self.bot.send_message(chat_id, text, reply_markup=keyboard)
        except TelegramForbiddenError:
            async with Session() as session:
                user = await session.get(User, chat_id)
                if user:
                    user.bot_blocked = True
                    await session.commit()
        except TelegramAPIError as exc:
            log.warning("Cannot message %s: %s", chat_id, exc)

    async def user_text(self, user_id: int, key: str, tab: str | None = None, review: str | None = None,
                        **params) -> None:
        """Balance / Stars / referral messages (not tied to an order). ``review`` adds a «⭐ Baholash» button."""
        lang = await user_lang(user_id)
        values = {k: fmt_sum(v) if k in ("amount", "balance") and isinstance(v, int) else v for k, v in params.items()}
        button = webapp_button(t(lang, "notify.open_app"), tab=tab) if tab else None
        rows = [[button]] if button else []
        if review:
            rows.append([webapp_button(t(lang, "rv.rate_btn"), review=review)])
        text = t(lang, f"wallet.{key}", **values)
        await add_notice(user_id, text, tab=tab or "")
        await self._send(user_id, text, markup(*rows) if rows else None)

    async def admin_topup(self, topup, key: str, **params) -> None:
        async with Session() as session:
            customer = await session.get(User, topup.user_id)
        who = (f"{customer.first_name} {customer.last_name}".strip() if customer else str(topup.user_id)) + \
            (f" (@{customer.username})" if customer and customer.username else "") + f" · id {topup.user_id}"
        for admin_id in get_settings().admin_ids:
            lang = await user_lang(admin_id)
            keyboard = None
            if key in ("topup_check", "topup_late"):
                keyboard = markup([InlineKeyboardButton(text=t(lang, "admin.btn_credit"), callback_data=f"t:confirm:{topup.id}"),
                                   InlineKeyboardButton(text=t(lang, "admin.btn_reject"), callback_data=f"t:reject:{topup.id}")])
            await self._send(admin_id, t(lang, f"admin.{key}", id=topup.id, user=who, amount=fmt_sum(int(topup.amount_uzs)),
                                         **params), keyboard)

    async def admin_balance_added(self, user_id: int, amount: int, balance: int, skip: int | None = None) -> None:
        """Money added to a customer's balance from the panel or /balance: every admin but the one who did it is told."""
        async with Session() as session:
            customer = await session.get(User, user_id)
        who = (f"{customer.first_name} {customer.last_name}".strip() if customer else str(user_id)) + \
            (f" (@{customer.username})" if customer and customer.username else "") + f" · id {user_id}"
        for admin_id in get_settings().admin_ids:
            if admin_id == skip:
                continue
            lang = await user_lang(admin_id)
            await self._send(admin_id, t(lang, "admin.balance_added", user=html.escape(who), amount=fmt_sum(int(amount)),
                                         balance=fmt_sum(int(balance))))

    async def purchase_receipt(self, purchase, png: bytes, admin_key: str, user_key: str, error: str = "") -> None:
        """Manual purchase paid from the balance: the receipt picture goes to the admins (incl. MANUAL_ADMIN_USERNAME
        when he has started the bot) with «Bajarildi / Qaytarish» buttons, and a copy to the customer."""
        from sqlalchemy import func, select
        settings = get_settings()
        targets = list(dict.fromkeys(settings.admin_ids))
        manual = (settings.manual_admin_username or "").lstrip("@").lower()
        if manual:
            async with Session() as session:
                row = (await session.execute(select(User.id).where(func.lower(User.username) == manual))).first()
            if row and row[0] not in targets:
                targets.append(row[0])
        what = self._purchase_what(purchase)
        for admin_id in targets:
            lang = await user_lang(admin_id)
            cb = lambda k, a: InlineKeyboardButton(text=t(lang, f"admin.{k}"), callback_data=f"p:{a}:{purchase.id}")
            keyboard = markup([cb("btn_mark_done", "done"), cb("btn_refunded", "refund")])
            caption = t(lang, f"admin.{admin_key}", id=purchase.id, what=what, to=purchase.recipient,
                        amount=fmt_sum(int(purchase.price_uzs)), user=purchase.user_id, error=error)
            try:
                await self.bot.send_photo(admin_id, BufferedInputFile(png, f"chek-P{purchase.id}.png"),
                                          caption=caption[:1024], reply_markup=keyboard)
            except TelegramAPIError as exc:
                log.warning("Cannot send receipt to %s: %s", admin_id, exc)
                await self._send(admin_id, caption, keyboard)
        lang = await user_lang(purchase.user_id)
        caption = t(lang, f"wallet.{user_key}", what=self._purchase_what(purchase, short=True), to=purchase.recipient,
                    amount=fmt_sum(int(purchase.price_uzs)))
        await add_notice(purchase.user_id, caption, tab="stars")
        try:
            await self.bot.send_photo(purchase.user_id, BufferedInputFile(png, f"chek-P{purchase.id}.png"), caption=caption[:1024])
        except TelegramAPIError as exc:
            log.warning("Cannot send receipt to customer %s: %s", purchase.user_id, exc)

    @staticmethod
    def _purchase_what(purchase, short: bool = False) -> str:
        what = f"{purchase.quantity} ⭐ Stars" if purchase.kind == "stars" else f"Premium {purchase.quantity}"
        if purchase.kind == "premium":
            what = f"Premium {purchase.quantity} oy"
        if purchase.kind != "tggift":
            return what
        import html as _html
        import json as _json
        try:
            meta = _json.loads(purchase.tx_json or "{}")
        except ValueError:
            meta = {}
        what = f"{meta.get('emoji', '🎁')} Telegram gift ({purchase.quantity} ⭐)"
        if short:
            return what
        what += "\n🙈 Anonim (ismni yashiring)" if meta.get("anonymous", True) else \
            f"\n👤 Ismi bilan: {_html.escape(meta.get('buyer') or '')}"
        if meta.get("comment"):
            what += f"\n💬 Izoh: «{_html.escape(meta['comment'])}»"
        return what

    async def admin_purchase(self, purchase, key: str, error: str = "") -> None:
        what = self._purchase_what(purchase)
        for admin_id in get_settings().admin_ids:
            lang = await user_lang(admin_id)
            cb = lambda k, a: InlineKeyboardButton(text=t(lang, f"admin.{k}"), callback_data=f"p:{a}:{purchase.id}")
            if key == "purchase_sign":
                keyboard = markup([admin_button(t(lang, "admin.btn_sign"))], [cb("btn_refunded", "refund")])
            else:
                keyboard = markup([cb("btn_retry", "retry"), cb("btn_refunded", "refund")], [cb("btn_mark_done", "done")])
            await self._send(admin_id, t(lang, f"admin.{key}", id=purchase.id, what=what, to=purchase.recipient,
                                         amount=fmt_sum(int(purchase.price_uzs)), user=purchase.user_id, error=error),
                             keyboard)

    def _params(self, order: Order, lang: str, extra: dict) -> dict:
        name = order.nft_name + (f" (+{t(lang, 'ext.label')})" if getattr(order, "kind", "rent") == "extend" else "")
        params = {"id": order.id, "name": name, "days": order.days, "amount": fmt_sum(order.amount_uzs),
                  "ton": ton_text(int(order.cost_nano or 0) or order.ton_total_nano), "end": fmt_dt(order.end_time),
                  "profit": fmt_sum(order.profit_uzs or 0)}
        if "left_seconds" in extra:
            params["left"] = fmt_left(extra.pop("left_seconds"), lang)
        if extra.get("kind") in ("rent", "connect"):
            extra["kind"] = t(lang, f"admin.kind_{extra['kind']}")
        params.update(extra)
        return params

    async def user(self, order: Order, key: str, **params) -> None:
        lang = await user_lang(order.user_id)
        text = t(lang, f"notify.{key}", **self._params(order, lang, params))
        target = order.parent_id if key == "extended" and order.parent_id else order.id
        rows = [[webapp_button(t(lang, "notify.open"), order=target)]]
        if key in ("tg_confirm", "tg_reminder_link") and params.get("link"):
            # Telegram's own login window opens from this button — the customer only taps «Log In»
            rows = [[InlineKeyboardButton(text=t(lang, "notify.tg_confirm_btn"), url=str(params["link"]))],
                    [webapp_button(t(lang, "notify.tg_back_btn"), order=target)]]
            if params.get("browser_link"):   # some Android versions don't open t.me/oauth: through the browser
                rows.insert(1, [InlineKeyboardButton(text=t(lang, "notify.tg_browser_btn"), url=str(params["browser_link"]))])
        if key == "expiring":
            rows.insert(0, [webapp_button(t(lang, "ext.btn"), order=order.id, extend=1)])
        if key == "displayed" and (order.kind or "rent") == "rent":
            rows.append([webapp_button(t(lang, "rv.rate_btn"), review=f"order_{order.id}")])
        keyboard = markup(*rows)
        await add_notice(order.user_id, text, order_id=target)
        try:
            await self.bot.send_message(order.user_id, text, reply_markup=keyboard)
        except TelegramForbiddenError:
            async with Session() as session:
                user = await session.get(User, order.user_id)
                if user:
                    user.bot_blocked = True
                    await session.commit()
        except TelegramAPIError as exc:
            log.warning("Cannot message user %s: %s", order.user_id, exc)

    async def admin(self, order: Order, key: str, buttons: str | None = None, **params) -> None:
        if key == "sign_connect_urgent" or key == "sign_needed":
            buttons = buttons or "sign"
        for admin_id in get_settings().admin_ids:
            lang = await user_lang(admin_id)
            text = t(lang, f"admin.{key}", **self._params(order, lang, dict(params)))
            try:
                await self.bot.send_message(admin_id, text, reply_markup=admin_buttons(order, buttons, lang))
            except TelegramAPIError as exc:
                log.warning("Cannot message admin %s: %s", admin_id, exc)

    async def admin_text(self, key: str, **params) -> None:
        for admin_id in get_settings().admin_ids:
            lang = await user_lang(admin_id)
            try:
                await self.bot.send_message(admin_id, t(lang, f"admin.{key}", **params))
            except TelegramAPIError as exc:
                log.warning("Cannot message admin %s: %s", admin_id, exc)

    async def receipt_to_admins(self, order: Order, *, file_id: str | None = None, kind: str = "photo",
                                data: bytes | None = None, filename: str = "receipt.jpg") -> tuple[str, str]:
        async with Session() as session:
            customer = await session.get(User, order.user_id)
        who = f"{customer.first_name} {customer.last_name}".strip() if customer else str(order.user_id)
        if customer and customer.username:
            who += f" (@{customer.username})"
        who += f" · id {order.user_id}"
        admins = get_settings().admin_ids
        if not admins:
            raise RuntimeError("ADMIN_IDS is empty")
        media = file_id or BufferedInputFile(data or b"", filename=filename)
        stored = file_id
        for admin_id in admins:
            lang = await user_lang(admin_id)
            label = order.nft_name + (f" (+{t(lang, 'ext.label')})" if order.kind == "extend" else "")
            caption = t(lang, "admin.new_receipt", id=order.id, user=who, name=label, days=order.days,
                        amount=fmt_sum(order.amount_uzs), ton=ton_text(int(order.cost_nano or 0) or order.ton_total_nano),
                        profit=fmt_sum(order.profit_uzs or 0))
            keyboard = admin_buttons(order, "review", lang)
            try:
                if kind == "photo":
                    message = await self.bot.send_photo(admin_id, stored or media, caption=caption, reply_markup=keyboard)
                    stored = stored or message.photo[-1].file_id
                else:
                    message = await self.bot.send_document(admin_id, stored or media, caption=caption, reply_markup=keyboard)
                    stored = stored or message.document.file_id
            except TelegramAPIError as exc:
                log.warning("Cannot send receipt to admin %s: %s", admin_id, exc)
        if not stored:
            raise RuntimeError("Receipt could not be delivered to any admin")
        return stored, kind
