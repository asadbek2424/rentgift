"""FastAPI app: Mini App static files + API + Telegram bot + background worker in one process."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import backup, orders
from .userbot import run_userbot
from .api import router as api_router, service_error_handler
from .config import get_settings
from .context import AppContext, NullNotifier, set_context
from .db import init_db
from .marketapp import DemoMarketapp, MarketappClient
from .pricing import RateProvider
from .ton import HotWallet, HotWalletError, same_address

from .logs import setup_logging

log = logging.getLogger("giftrent")
ROOT = Path(__file__).resolve().parent.parent
WEBAPP = ROOT / "webapp"


def build_context() -> AppContext:
    settings = get_settings()
    if settings.demo_mode:
        market = DemoMarketapp()
    else:
        market = MarketappClient(settings.marketapp_api_token, settings.marketapp_base_url, settings.marketapp_rps)
    hot = None
    if settings.wallet_mode == "hot":
        hot = HotWallet(settings.hot_wallet_mnemonic, settings.toncenter_url, settings.toncenter_api_key,
                        expected_address=settings.admin_wallet_address)
        log.info("Hot wallet enabled: %s (%s)", hot.address.to_str(is_bounceable=False), hot.derivation)
    return AppContext(settings=settings, market=market, rates=RateProvider(), hot_wallet=hot, notifier=NullNotifier())


@asynccontextmanager
async def lifespan(app: FastAPI):
    setup_logging()
    settings = get_settings()
    await init_db()
    from . import leaderboard
    try:
        await leaderboard.backfill()      # first start with the weekly leaderboard: count this week's payments
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("Leaderboard backfill failed: %s", exc)
    from . import runtime_config
    await runtime_config.apply_all()      # admin-panel overrides on top of Railway/.env values
    from . import staff
    await staff.apply_all()               # admins / operators added in the panel
    ctx = build_context()
    tasks: list[asyncio.Task] = []
    if settings.run_bot and settings.bot_token:
        from .bot import configure_bot, create_bot
        from .bot.notify import BotNotifier
        bot, dp = create_bot(settings)
        ctx.bot = bot
        ctx.notifier = BotNotifier(bot)
        with contextlib.suppress(Exception):
            await configure_bot(bot, settings)
        with contextlib.suppress(Exception):
            me = await bot.get_me()
            ctx.bot_username = me.username or ""
            # t.me/<bot>?startapp=… opens the Mini App only when BotFather has a Main Mini App for the bot;
            # otherwise share links use ?start=… and the bot answers with a button that opens the gift.
            ctx.bot_main_app = bool(getattr(me, "has_main_web_app", False))
        tasks.append(asyncio.create_task(dp.start_polling(bot, handle_signals=False), name="bot"))
    elif settings.run_bot:
        log.warning("BOT_TOKEN is empty: the Telegram bot is not started")
    set_context(ctx)
    tasks.append(asyncio.create_task(orders.worker_loop(ctx), name="worker"))
    tasks.append(asyncio.create_task(backup.backup_loop(ctx), name="backup"))
    tasks.append(asyncio.create_task(run_userbot(ctx), name="userbot"))
    from .monitor import monitor_loop
    tasks.append(asyncio.create_task(monitor_loop(ctx), name="monitor"))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        await ctx.market.close()
        await ctx.rates.close()
        if ctx.hot_wallet:
            await ctx.hot_wallet.close()
        if ctx.bot:
            await ctx.bot.session.close()


def create_app() -> FastAPI:
    app = FastAPI(title="RentaGift", lifespan=lifespan, docs_url=None, redoc_url=None)
    app.include_router(api_router)
    from .panel import router as panel_router
    app.include_router(panel_router)
    app.add_exception_handler(orders.ServiceError, service_error_handler)

    # The standalone admin panel lives on another domain (Vercel / second Railway service): allow it via CORS.
    origins = get_settings().admin_origins
    if origins:
        from fastapi.middleware.cors import CORSMiddleware
        app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False,
                           allow_methods=["GET", "POST", "OPTIONS"],
                           allow_headers=["Authorization", "Content-Type", "X-Telegram-Init-Data"], max_age=600)

    @app.get("/health")
    async def health():
        return {"ok": True}

    @app.get("/tonconnect-manifest.json")
    async def manifest():
        s = get_settings()
        return JSONResponse({"url": s.webapp_base, "name": s.app_name, "iconUrl": f"{s.webapp_base}/static/img/icon.png"},
                            headers={"Access-Control-Allow-Origin": "*"})

    @app.middleware("http")
    async def revalidate_static(request, call_next):
        # Telegram's WebView caches /static aggressively; force revalidation (ETag → cheap 304)
        # so a redeploy is picked up immediately instead of mixing new HTML with old CSS/JS.
        started = time.monotonic()
        response = await call_next(request)
        path = request.url.path
        took = time.monotonic() - started
        if path.startswith("/api/") and took > 1.5:      # find out what makes the app slow to open
            logging.getLogger("rentgift.slow").warning("slow %s %s: %.1fs", request.method, path, took)
        if path.startswith(("/static/", "/locales/")) or path in ("/admin/", "/admin/index.html"):
            response.headers["Cache-Control"] = "no-cache"
        if path.startswith("/admin"):
            response.headers["X-Frame-Options"] = "DENY"
            response.headers["X-Robots-Tag"] = "noindex, nofollow"
            response.headers["Referrer-Policy"] = "no-referrer"
        return response

    # Admin panel (React build) at /admin/ — built by the Dockerfile into admin_dist/, or `npm run build` locally.
    admin_dir = next((d for d in (ROOT / "admin_dist", ROOT / "admin-panel" / "dist") if (d / "index.html").exists()), None)
    if admin_dir is not None:
        from fastapi.responses import RedirectResponse

        @app.get("/admin", include_in_schema=False)
        async def admin_redirect():
            return RedirectResponse("/admin/")

        app.mount("/admin", StaticFiles(directory=admin_dir, html=True), name="admin")

    app.mount("/locales", StaticFiles(directory=ROOT / "locales"), name="locales")
    app.mount("/static", StaticFiles(directory=WEBAPP), name="static")

    @app.get("/")
    async def index():
        # the design chosen in the admin panel («Dizaynlar») goes into the page before js/snow.js reads it
        from fastapi.responses import HTMLResponse
        from . import design
        html = (WEBAPP / "index.html").read_text(encoding="utf-8")
        active = await design.current()
        html = html.replace("<!--design-->", f'<script>window.__design="{active}";</script>', 1)
        return HTMLResponse(html, headers={"Cache-Control": "no-cache"})

    return app


app = create_app()
