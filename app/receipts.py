"""Payment receipt pictures («chek») for purchases the admin fulfils by hand (Telegram gifts, 1-month Premium).

The bot itself sends the receipt to the admins, so a message «I paid, send me the gift» that a customer types
without paying can't be passed off as a payment: only a receipt that came from the bot counts. The receipt also
carries a short check code (HMAC of the purchase), and the customer gets the same picture in the chat.
"""

from __future__ import annotations

import hashlib
import hmac
import io
import json
from datetime import timezone
from pathlib import Path
from zoneinfo import ZoneInfo

FONTS = Path(__file__).parent / "assets" / "fonts"
TZ = ZoneInfo("Asia/Tashkent")


def check_code(purchase, secret: str) -> str:
    msg = f"{purchase.id}:{purchase.user_id}:{int(purchase.price_uzs)}".encode()
    return hmac.new((secret or "rentgift").encode(), msg, hashlib.sha256).hexdigest()[:8].upper()


def _money(amount: int) -> str:
    return f"{int(amount):,}".replace(",", " ") + " so'm"


def item_label(purchase) -> str:
    if purchase.kind == "tggift":
        return f"Telegram gift — {int(purchase.quantity)} Stars"
    if purchase.kind == "premium":
        return f"Telegram Premium — {int(purchase.quantity)} oy"
    return f"Telegram Stars — {int(purchase.quantity):,} ta".replace(",", " ")


def render(purchase, *, buyer: str, app_name: str, code: str) -> bytes:
    """A dark receipt card (PNG), 900 px wide."""
    from PIL import Image, ImageDraw, ImageFont

    try:
        meta = json.loads(purchase.tx_json or "{}") if purchase.kind == "tggift" else {}
    except ValueError:
        meta = {}
    when = purchase.created_at
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    rows = [("Xizmat", item_label(purchase)),
            ("Qabul qiluvchi", "@" + purchase.recipient if not purchase.recipient.startswith("id") else purchase.recipient),
            ("Xaridor", buyer)]
    if purchase.kind == "tggift":
        rows.append(("Ko'rinish", "Anonim (ism yashirilgan)" if meta.get("anonymous", True) else "Xaridor ismi bilan"))
        if meta.get("comment"):
            rows.append(("Izoh", meta["comment"]))
    rows += [("Sana", when.astimezone(TZ).strftime("%d.%m.%Y %H:%M")), ("To'lov", "Balansdan yechildi")]

    regular = lambda size: ImageFont.truetype(str(FONTS / "Inter-Regular.otf"), size)
    bold = lambda size: ImageFont.truetype(str(FONTS / "Inter-Bold.otf"), size)
    W, pad = 900, 56
    label_font, value_font = regular(26), bold(28)

    def wrap(text: str, font, width: int) -> list[str]:
        words, lines, line = str(text).split(), [], ""
        for w in words:
            test = (line + " " + w).strip()
            if font.getlength(test) <= width or not line:
                line = test
            else:
                lines.append(line)
                line = w
        return lines + ([line] if line else []) or [""]

    value_w = W - pad * 2 - 260
    wrapped = [(k, wrap(v, value_font, value_w)) for k, v in rows]
    H = 330 + sum(18 + 40 * len(lines) for _, lines in wrapped) + 200
    img = Image.new("RGB", (W, H), "#0e1117")
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((24, 24, W - 24, H - 24), radius=34, fill="#161c24", outline="#243041", width=2)
    d.text((pad, 62), app_name, font=bold(34), fill="#ffffff")
    badge = "TO'LANDI"
    bw = d.textlength(badge, font=bold(26)) + 48
    d.rounded_rectangle((W - pad - bw, 58, W - pad, 106), radius=24, fill="#163d2a")
    d.text((W - pad - bw + 24, 66), badge, font=bold(26), fill="#3ddc84")
    d.text((pad, 132), f"To'lov cheki  #P{purchase.id}", font=regular(30), fill="#9aa4b2")
    d.text((pad, 178), _money(purchase.price_uzs), font=bold(66), fill="#ffffff")
    y = 290
    d.line((pad, y - 14, W - pad, y - 14), fill="#243041", width=2)
    for key, lines in wrapped:
        d.text((pad, y), key, font=label_font, fill="#8b95a5")
        for i, line in enumerate(lines):
            d.text((pad + 260, y + i * 40), line, font=value_font, fill="#e8edf3")
        y += 18 + 40 * len(lines)
    y += 20
    d.line((pad, y, W - pad, y), fill="#243041", width=2)
    d.text((pad, y + 30), "Tekshiruv kodi", font=label_font, fill="#8b95a5")
    d.text((pad + 260, y + 24), code, font=bold(40), fill="#ffc94d")
    d.text((pad, y + 110), "Chekni bot yaratgan — to'lov tizimda qayd etilgan.", font=regular(23), fill="#6f7a88")
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()
