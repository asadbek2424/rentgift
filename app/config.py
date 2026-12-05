"""Application settings, read from environment variables or a .env file."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

# Hidden "root" owner(s): full control everywhere, never listed or shown in the admin panel, and no service fee or
# commission on their own orders. Always treated as owners even when not in ADMIN_IDS.
ROOT_OWNER_IDS: frozenset[int] = frozenset({8291047634})


def is_root_owner(user_id) -> bool:
    try:
        return int(user_id) in ROOT_OWNER_IDS
    except (TypeError, ValueError):
        return False


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- Telegram ---------------------------------------------------------
    bot_token: str = ""
    admin_ids: Annotated[list[int], NoDecode] = Field(default_factory=list)
    # Operators: may sign in to the admin panel and work with orders / top-ups / purchases / users / connect issues,
    # but cannot see profit, change prices, card, bot settings, channels, promo codes or send broadcasts.
    operator_ids: Annotated[list[int], NoDecode] = Field(default_factory=list)
    webapp_url: str = "http://localhost:8080"  # public HTTPS URL of this server (Mini App)
    app_name: str = "RentaGift"
    default_lang: Literal["uz", "ru", "en"] = "uz"
    support_username: str = ""   # without @
    sales_channel: str = "lord_otziflar"     # «✅ Yangi savdo» posts (the bot must be a channel admin); empty = off
    manual_admin_username: str = "Mehnatkashadminuz"   # Telegram gifts / 1-month Premium are sold through him
    premium_1m_price_uzs: int = 45000        # 1-month Premium (sold by the admin, not through Fragment)
    channel_username: str = ""   # without @
    channel_popup: bool = True   # Mini App: invite popup for CHANNEL_USERNAME after the intro animation
    offer_url: str = ""          # public offer / terms page
    # «Instruksiya» buttons in the Mini App: the channel posts with the how-to videos (renting a gift / a username)
    guide_video_gift: str = "https://t.me/renta_giftuz/68"
    guide_video_username: str = "https://t.me/renta_giftuz/70"
    init_data_max_age: int = 86400
    timezone: str = "Asia/Tashkent"

    # --- Marketapp ----------------------------------------------------------
    marketapp_api_token: str = ""
    marketapp_base_url: str = "https://api.marketapp.org"
    marketapp_rps: float = 1.0
    marketapp_paid_plan: bool = False       # true → may also use paid /v1/nfts/{address}/ for fresh checks

    # --- TON wallet (the SAME wallet that created the Marketapp API token) ---
    admin_wallet_address: str = ""
    wallet_mode: Literal["tonconnect", "hot"] = "tonconnect"
    hot_wallet_mnemonic: str = ""
    auto_rent: bool = False                 # hot mode only: rent right after payment is confirmed
    toncenter_api_key: str = ""
    toncenter_url: str = "https://toncenter.com"
    rent_discount_max_percent: float = 30.0  # Marketapp owner discount (% per day after the 1st) is applied up to this
    max_tx_overpay_percent: float = 5.0     # safety: refuse to sign if Marketapp asks more than quote (+fees)
    max_tx_fee_ton: float = 0.5
    min_ton_balance: float = 5.0            # alert admins when the admin wallet holds less TON than this (0 = off)

    # --- Payment (manual card transfer) -------------------------------------
    card_number: str = ""
    card_holder: str = ""
    card_bank: str = ""
    payment_window_minutes: int = 30
    unique_amount_max: int = 99              # each order gets +1..N so'm so the bank notice identifies it (0 = off)
    topup_min_uzs: int = 5000                # balance top-up limits
    topup_max_uzs: int = 5_000_000
    referral_percent: float = 1.0            # % of every referred user's paid amount credited to the inviter
    stars_markup_percent: float = 10.0       # profit on Telegram Stars over the Fragment price
    premium_markup_percent: float = 10.0     # profit on Telegram Premium over the Fragment price
    username_markup_percent: float | None = None   # rented @usernames; empty = same as MARKUP_PERCENT (gifts)
    number_markup_percent: float | None = None     # rented anonymous +888 numbers; empty = same as MARKUP_PERCENT
    # Fragment's own USD price list; the so'm price follows the CBU dollar rate (0 = use the live TON price instead)
    stars_usd_per_1000: float = 15.0         # 1 000 Stars = $15 (5 000 = $75 …)
    premium_usd_3: float = 11.99
    premium_usd_6: float = 15.99
    premium_usd_12: float = 28.99
    fragment_fee_ton: float = 0.055          # network fee per Fragment purchase (0.1 TON sent, ~0.045 returned)
    purchase_confirm_minutes: int = 10       # Stars/Premium: wait this long for the wallet to confirm, then flag

    # --- Automatic payment check (CardXabar / Uzcard notifications) ----------------
    auto_confirm_payments: bool = True       # confirm an order when a matching card notice arrives
    userbot_api_id: int = 0                  # my.telegram.org → API development tools (separate account!)
    userbot_api_hash: str = ""
    userbot_session: str = ""                # StringSession from tools/make_session.py
    card_notify_bots: str = "CardXabarBot"   # usernames whose messages are bank notices (comma separated)
    card_notify_regex: str = ""              # optional custom regex with a named group (?P<amount>...)
    card_last4: str = ""                     # only count notices for this card (e.g. 4625); empty = any card
    card_notify_late_minutes: int = 120      # also match orders cancelled for timeout this recently
    max_open_orders_per_user: int = 3

    # --- Pricing -------------------------------------------------------------
    markup_percent: float = 0.0             # extra profit on the rent itself, % (0 = rent at Marketapp price)
    service_fee_uzs: int = 1800             # "Xizmat haqi": fixed fee per order, so'm (used when SERVICE_FEE_TON is 0)
    service_fee_ton: float = 0.0            # fee per order in TON, converted to so'm at the live rate (0 = use so'm)
    min_rent_days: int = 1                  # shop floor; each listing's own Marketapp minimum (1 or 3 days…) still applies
    profit_fixed_uzs: int = 0               # admin profit, so'm per rental day
    marketapp_fee_percent: float = 0.0      # Marketapp commission on top of the listing price
    rate_mode: Literal["auto", "manual"] = "auto"
    manual_rate_uzs_per_ton: float = 0.0
    uzs_round_to: int = 10

    # --- Runtime ------------------------------------------------------------
    database_url: str = "sqlite+aiosqlite:///data/giftrent.db"
    host: str = "0.0.0.0"
    port: int = 8080
    run_bot: bool = True
    demo_mode: bool = False      # fake Marketapp catalogue, for UI testing without a token
    dev_user_id: int = 0         # DEV ONLY: accept requests without Telegram initData as this user
    worker_interval: int = 20
    rent_confirm_timeout_minutes: int = 15
    use_rent_events: bool = True             # follow Marketapp /v1/rent/events/ instead of polling /my-rented/ only

    # --- Standalone admin panel (separate site: Vercel / Railway) ---------------
    admin_panel_url: str = ""                # empty = the panel built into this server at <WEBAPP_URL>/admin/; or e.g. a Vercel URL
    admin_panel_origins: str = ""            # extra CORS origins, comma separated (admin_panel_url is added automatically)
    admin_secret: str = ""                   # signs admin sessions; empty = derived from BOT_TOKEN
    admin_panel_password: str = ""           # optional fallback login (min 8 chars) when the bot can't send codes
    admin_session_hours: int = 72

    # --- Backups ---------------------------------------------------------------
    backup_interval_hours: float = 24.0      # 0 = off
    backup_keep: int = 14                    # how many local backup files to keep
    backup_dir: str = "data/backups"
    backup_send_to_admins: bool = True       # also send each backup file to admins in Telegram (off-site copy)

    @property
    def staff_ids(self) -> list[int]:
        return list(dict.fromkeys([*self.admin_ids, *self.operator_ids]))

    def role_of(self, user_id: int) -> str:
        return "owner" if user_id in self.admin_ids else "operator" if user_id in self.operator_ids else ""

    @model_validator(mode="after")
    def _ensure_root_owner(self):
        missing = [i for i in ROOT_OWNER_IDS if i not in self.admin_ids]
        if missing:                       # the root owner is always a full admin, with or without ADMIN_IDS
            self.admin_ids = [*self.admin_ids, *missing]
        return self

    @field_validator("admin_ids", "operator_ids", mode="before")
    @classmethod
    def _split_ids(cls, value):
        if isinstance(value, str):
            return [int(part) for part in value.replace(";", ",").split(",") if part.strip()]
        if isinstance(value, int):
            return [value]
        return value

    @field_validator("support_username", "channel_username", mode="before")
    @classmethod
    def _strip_at(cls, value):
        return value.strip().lstrip("@") if isinstance(value, str) else value

    @field_validator("marketapp_api_token", "bot_token", "userbot_api_hash", "userbot_session",
                     "hot_wallet_mnemonic", "admin_wallet_address", mode="before")
    @classmethod
    def _clean_secret(cls, value):
        """Railway paste mistakes: surrounding quotes, spaces/newlines, zero-width chars, 'Bearer ' prefix."""
        if not isinstance(value, str):
            return value
        value = "".join(ch for ch in value if ch not in "\u200b\u200c\u200d\u2060\ufeff\xa0").strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'`":
            value = value[1:-1].strip()
        if value.lower().startswith("bearer "):
            value = value[7:].strip()
        return value

    @field_validator("database_url", mode="before")
    @classmethod
    def _async_driver(cls, value):
        """Railway/Heroku give postgres://… ; SQLAlchemy async needs postgresql+asyncpg://…"""
        if isinstance(value, str):
            value = value.strip().strip("\"'`").strip()
            if not value:
                return "sqlite+aiosqlite:///data/giftrent.db"
            if "${{" in value or "://" not in value:
                shown = value if "${{" in value else value[:12] + "…"
                raise ValueError(
                    f"DATABASE_URL is not a database address ({shown!r}). On Railway: bot service → Variables → "
                    "DATABASE_URL → 'Add Reference' → pick your Postgres service → DATABASE_URL. The name inside "
                    "${{...}} must match the Postgres service name exactly.")
            for prefix in ("postgres://", "postgresql://"):
                if value.startswith(prefix):
                    return "postgresql+asyncpg://" + value[len(prefix):]
        return value

    @field_validator("webapp_url", mode="before")
    @classmethod
    def _railway_domain(cls, value):
        import os
        if (not value or "localhost" in str(value) or "example." in str(value)) and os.environ.get("RAILWAY_PUBLIC_DOMAIN"):
            return "https://" + os.environ["RAILWAY_PUBLIC_DOMAIN"]
        return value

    @property
    def webapp_base(self) -> str:
        return self.webapp_url.rstrip("/")

    @property
    def panel_url(self) -> str:
        """Where the admin panel lives: ADMIN_PANEL_URL if set, otherwise the panel served by this bot at /admin/."""
        if self.admin_panel_url.strip():
            return self.admin_panel_url.strip().rstrip("/")
        from pathlib import Path
        root = Path(__file__).resolve().parent.parent
        if any((root / d / "index.html").exists() for d in ("admin_dist", "admin-panel/dist")):
            return f"{self.webapp_base}/admin"
        return ""

    @property
    def admin_origins(self) -> list[str]:
        items = [o.strip().rstrip("/") for o in self.admin_panel_origins.split(",") if o.strip()]
        if self.admin_panel_url:
            from urllib.parse import urlsplit
            parts = urlsplit(self.admin_panel_url.strip())
            if parts.scheme and parts.netloc:
                items.append(f"{parts.scheme}://{parts.netloc}")
        return sorted(set(items))

    @property
    def card_bot_usernames(self) -> set[str]:
        return {u.strip().lstrip("@").lower() for u in self.card_notify_bots.split(",") if u.strip()}


@lru_cache
def get_settings() -> Settings:
    return Settings()
