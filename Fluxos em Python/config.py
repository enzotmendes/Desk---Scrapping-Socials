import os
from dotenv import load_dotenv

load_dotenv()

# ── Apify ────────────────────────────────────────────────────────────────────
APIFY_TOKEN = os.getenv("APIFY_TOKEN", "")  # set in .env
APIFY_ACTOR_ID = os.getenv("APIFY_ACTOR_ID", "apify/instagram-scraper")
APIFY_INSTAGRAM_REEL_ACTOR_ID = os.getenv("APIFY_INSTAGRAM_REEL_ACTOR_ID", "apify/instagram-reel-scraper")
APIFY_YOUTUBE_ACTOR_ID = os.getenv("APIFY_YOUTUBE_ACTOR_ID", "streamers/youtube-scraper")

# ── Supabase ─────────────────────────────────────────────────────────────────
SUPABASE_URL   = os.getenv("SUPABASE_URL", "")  # set in .env
SUPABASE_ANON  = os.getenv("SUPABASE_ANON", "")  # set in .env

# Service-role key bypasses RLS — used by the backend to insert posts
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_KEY", "")
_auth_key = SUPABASE_SERVICE_KEY or SUPABASE_ANON

SUPABASE_HEADERS = {
    "apikey":        _auth_key,
    "Authorization": f"Bearer {_auth_key}",
    "Content-Type":  "application/json",
    "Prefer":        "return=representation,resolution=merge-duplicates",
}

# ── Anthropic ─────────────────────────────────────────────────────────────────
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")   # obrigatório no .env

# ── OpenRouter (Vision para carrossel) ───────────────────────────────────────
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")  # set in .env
OPENROUTER_VISION_MODEL = "anthropic/claude-haiku-4-5"

# ── Groq (Whisper transcrição) ────────────────────────────────────────────────
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")  # set in .env

# ── Claude models ─────────────────────────────────────────────────────────────
CLAUDE_MODEL_ESTATICOS  = "claude-sonnet-4-20250514"
CLAUDE_MODEL_CARROSSEL  = "claude-sonnet-4-20250514"
CLAUDE_MODEL_VIDEOS     = "claude-sonnet-4-20250514"

# ── Ad Intelligence ──────────────────────────────────────────────────────────
CLAUDE_MODEL_ADS = "claude-sonnet-4-20250514"
BACKEND_URL = os.getenv("BACKEND_URL", "https://criativos-i9.onrender.com")
FACEBOOK_ADS_ACTOR_ID = os.getenv("FACEBOOK_ADS_ACTOR_ID", "curious_coder~facebook-ads-library-scraper")

# -- Scheduler ---------------------------------------------------------------
SCHEDULER_CRON_DAY_OF_WEEK = os.getenv("SCHEDULER_CRON_DAY_OF_WEEK", "mon")
SCHEDULER_CRON_HOUR = int(os.getenv("SCHEDULER_CRON_HOUR", "11"))  # 11 UTC = 8h BRT
SCHEDULER_CRON_MINUTE = int(os.getenv("SCHEDULER_CRON_MINUTE", "0"))
SCHEDULER_MIN_INTERVAL_DAYS = int(os.getenv("SCHEDULER_MIN_INTERVAL_DAYS", "6"))
