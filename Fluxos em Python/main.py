"""
N-HUB Pipeline — Instagram Content Automation
FastAPI app com 3 endpoints webhook (um por fluxo).

Rotas:
  POST /webhook/estaticos   ← imagens simples
  POST /webhook/carrossel   ← carrosseis (Sidecar)
  POST /webhook/videos      ← vídeos (Whisper + Claude)

Todos os fluxos rodam em background (retornam 200 imediatamente).
"""

import base64
import json
import logging
import re
import sys
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlparse

from fastapi import BackgroundTasks, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from flows.estaticos import process_estaticos
from flows.carrossel import process_carrossel
from flows.videos import process_videos
from flows.ad_intelligence import trigger_collection, process_ad_intelligence_webhook
from bestcontent import rank_and_curate
from roteiro import generate_roteiro
from scheduler import start_scheduler, shutdown_scheduler
from config import APIFY_ACTOR_ID, APIFY_TOKEN, APIFY_YOUTUBE_ACTOR_ID, BACKEND_URL, SUPABASE_URL
from transcribe_batch import router as transcribe_batch_router
from utils import _client, fetch_apify_dataset, supabase_find_one, supabase_patch, supabase_post

# ── Logging ───────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler("nhub_pipeline.log", encoding="utf-8"),
    ],
)
logger = logging.getLogger(__name__)


def _escape_json_string(value: str) -> str:
    return (
        value
        .replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\t", "\\t")
    )


def _build_payload_template(payload: dict) -> str:
    parts = ['"resource": {{resource}}']

    for key, value in payload.items():
        if value is None:
            parts.append(f'"{key}": null')
            continue

        if isinstance(value, (int, float)) and not isinstance(value, bool):
            parts.append(f'"{key}": {value}')
            continue

        if isinstance(value, bool):
            parts.append(f'"{key}": {"true" if value else "false"}')
            continue

        serialized = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        parts.append(f'"{key}": "{_escape_json_string(serialized)}"')

    return "{" + ", ".join(parts) + "}"


def _normalize_start_urls(start_urls) -> list[dict]:
    if not isinstance(start_urls, list):
        return []

    normalized = []
    for item in start_urls:
        if isinstance(item, str) and item.strip():
            normalized.append({"url": item.strip()})
            continue

        if isinstance(item, dict):
            url = item.get("url")
            if isinstance(url, str) and url.strip():
                normalized.append({"url": url.strip()})

    return normalized


def _normalize_youtube_channel_url(url: str) -> str:
    trimmed = (url or "").strip()
    if not trimmed:
        return ""

    try:
        parsed = urlparse(trimmed)
        path = (parsed.path or "").rstrip("/")
        if path.endswith("/videos") or path.endswith("/shorts") or path.endswith("/streams"):
            return trimmed

        normalized_path = f"{path}/videos" if path else "/videos"
        return parsed._replace(path=normalized_path, params="", query="", fragment="").geturl()
    except Exception:
        return trimmed


def _normalize_base_url(value: str | None) -> str:
    return (value or "").strip().rstrip("/")


def _is_private_hostname(hostname: str | None) -> bool:
    if not hostname:
        return True

    lower = hostname.lower()
    if lower in {"localhost", "127.0.0.1", "::1"}:
        return True
    if lower.endswith(".local"):
        return True
    if lower.startswith("10."):
        return True
    if lower.startswith("192.168."):
        return True
    if lower.startswith("172."):
        parts = lower.split(".")
        if len(parts) > 1:
            try:
                second_octet = int(parts[1])
                return 16 <= second_octet <= 31
            except ValueError:
                return False
    return False


def _is_public_base_url(value: str | None) -> bool:
    normalized = _normalize_base_url(value)
    if not normalized:
        return False

    parsed = urlparse(normalized)
    if parsed.scheme not in {"http", "https"}:
        return False

    return not _is_private_hostname(parsed.hostname)


def _resolve_backend_base_url(request: Request, requested_base_url: str | None = None) -> str:
    request_base_url = _normalize_base_url(str(request.base_url))
    for candidate in (requested_base_url, request_base_url, BACKEND_URL):
        normalized = _normalize_base_url(candidate)
        if _is_public_base_url(normalized):
            return normalized
    return ""


def _safe_int(value, fallback):
    try:
        return int(value)
    except Exception:
        return fallback


def _get_value_by_path(source: dict, path: str):
    current = source
    for segment in path.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(segment)
    return current


def _pick_first(source: dict, paths: list[str]):
    for path in paths:
        value = _get_value_by_path(source, path)
        if value is None:
            continue
        if isinstance(value, str) and not value.strip():
            continue
        return value
    return None


def _to_text(value) -> str | None:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed or None


def _to_number(value) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if value == value:
            return round(value)
        return None

    if not isinstance(value, str):
        return None

    normalized = value.strip().lower().replace(",", "")
    if not normalized:
        return None

    compact = normalized.replace(" ", "")
    if compact[-1:] in {"k", "m", "b"}:
        try:
            base = float(compact[:-1])
            multiplier = {"k": 1_000, "m": 1_000_000, "b": 1_000_000_000}[compact[-1]]
            return round(base * multiplier)
        except Exception:
            return None

    digits = "".join(ch for ch in normalized if ch.isdigit() or ch in {".", "-"})
    if not digits:
        return None

    try:
        return round(float(digits))
    except Exception:
        return None


def _format_duration_from_seconds(seconds: int) -> str:
    safe = max(0, int(seconds))
    hours = safe // 3600
    minutes = (safe % 3600) // 60
    remaining_seconds = safe % 60

    if hours > 0:
        return f"{hours}:{minutes:02d}:{remaining_seconds:02d}"
    return f"{minutes}:{remaining_seconds:02d}"


def _parse_duration_seconds(value) -> int | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value)

    if not isinstance(value, str):
        return None

    trimmed = value.strip()
    if not trimmed:
        return None

    try:
        numbers = [int(part) for part in trimmed.split(":")]
    except Exception:
        return None

    if len(numbers) == 3:
        return numbers[0] * 3600 + numbers[1] * 60 + numbers[2]
    if len(numbers) == 2:
        return numbers[0] * 60 + numbers[1]
    return None


def _parse_published_at(value) -> str | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        milliseconds = value if value > 1_000_000_000_000 else value * 1000
        return datetime.fromtimestamp(milliseconds / 1000, timezone.utc).isoformat()

    if not isinstance(value, str):
        return None

    trimmed = value.strip()
    if not trimmed:
        return None

    cleaned = trimmed.removeprefix("Streamed ").removeprefix("streamed ")
    cleaned = cleaned.removeprefix("Premiered ").removeprefix("premiered ")
    cleaned = cleaned.removeprefix("Updated ").removeprefix("updated ")

    try:
        return datetime.fromisoformat(cleaned.replace("Z", "+00:00")).isoformat()
    except Exception:
        pass

    relative_match = re.search(
        r"(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago",
        cleaned,
        re.IGNORECASE,
    )
    if not relative_match:
        return None

    amount = int(relative_match.group(1))
    unit = relative_match.group(2).lower()
    current = datetime.now(timezone.utc).replace(microsecond=0)

    if unit == "second":
        return (current - timedelta(seconds=amount)).isoformat()
    if unit == "minute":
        return (current - timedelta(minutes=amount)).isoformat()
    if unit == "hour":
        return (current - timedelta(hours=amount)).isoformat()
    if unit == "day":
        return (current - timedelta(days=amount)).isoformat()
    if unit == "week":
        return (current - timedelta(days=amount * 7)).isoformat()
    if unit == "month":
        return (current - timedelta(days=amount * 30)).isoformat()
    if unit == "year":
        return (current - timedelta(days=amount * 365)).isoformat()

    return None


def _extract_video_id(url: str | None, fallback) -> str | None:
    fallback_text = _to_text(fallback)
    if fallback_text:
        return fallback_text

    if not url:
        return None

    try:
        parsed = urlparse(url)
        if "youtu.be" in parsed.netloc:
            return parsed.path.lstrip("/") or None

        for part in (parsed.query or "").split("&"):
            if part.startswith("v="):
                return part.split("=", 1)[1] or None

        if "/shorts/" in parsed.path:
            return parsed.path.split("/shorts/", 1)[1].split("/", 1)[0] or None
    except Exception:
        return None

    return None


def _parse_resource(raw_resource) -> dict:
    if isinstance(raw_resource, dict):
        return raw_resource

    if isinstance(raw_resource, str):
        try:
            parsed = json.loads(raw_resource)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    return {}


async def _save_youtube_video(data: dict):
    channel_id = str(data.get("channel_id") or "").strip()
    video_id = str(data.get("video_id") or "").strip()
    if not channel_id or not video_id:
        return

    existing = await supabase_find_one(
        "youtube_videos",
        {"channel_id": channel_id, "video_id": video_id},
        select="id",
    )

    if existing and existing.get("id"):
        await supabase_patch(f"youtube_videos?id=eq.{existing['id']}", data)
        return

    await supabase_post("youtube_videos", data)


async def process_youtube_webhook(body: dict):
    resource = _parse_resource(body.get("resource"))
    dataset_id = resource.get("defaultDatasetId") if isinstance(resource, dict) else None
    channel_row_id = str(body.get("channel_row_id") or "").strip()
    source_type = "video" if body.get("source_type") == "video" else "channel"
    source_name = _to_text(body.get("source_name"))

    if not dataset_id or not channel_row_id:
        logger.error("[youtube] dataset_id ou channel_row_id ausente no webhook")
        return

    logger.info(f"[youtube] dataset_id={dataset_id} channel_row_id={channel_row_id}")
    items = await fetch_apify_dataset(dataset_id)
    now = datetime.now(timezone.utc).isoformat()
    first_item = items[0] if items and isinstance(items[0], dict) else {}

    channel_update: dict[str, object] = {
        "last_scraped_at": now,
        "updated_at": now,
        "source_type": source_type,
    }

    resolved_channel_id = _pick_first(first_item, ["channelId", "channelID"])
    resolved_handle = _pick_first(first_item, ["channelHandle", "channelUsername"])
    resolved_name = _pick_first(first_item, ["channelName", "channelTitle"])
    resolved_url = _pick_first(first_item, ["channelUrl"])
    resolved_thumbnail = _pick_first(first_item, [
        "channelThumbnail",
        "channelThumbnailUrl",
        "channelAvatarUrl",
        "channel.avatarUrl",
        "thumbnailUrl",
        "thumbnail.url",
    ])
    resolved_description = _pick_first(first_item, ["channelDescription", "channel.description", "description"])
    resolved_subscribers = _to_number(_pick_first(first_item, [
        "numberOfSubscribers",
        "subscriberCount",
        "subscribers",
        "channelSubscriberCount",
    ]))
    resolved_video_count = _to_number(_pick_first(first_item, ["numberOfVideos", "videoCount", "channelVideoCount"]))

    if isinstance(resolved_channel_id, str):
        channel_update["channel_id"] = resolved_channel_id
    if _to_text(resolved_handle):
        channel_update["handle"] = _to_text(resolved_handle)
    if source_type == "video":
        if source_name:
            channel_update["name"] = source_name
    elif _to_text(resolved_name):
        channel_update["name"] = _to_text(resolved_name)
    if _to_text(resolved_url):
        channel_update["url"] = _to_text(resolved_url)
    if _to_text(resolved_thumbnail):
        channel_update["thumbnail"] = _to_text(resolved_thumbnail)
    if _to_text(resolved_description):
        channel_update["description"] = _to_text(resolved_description)
    if resolved_subscribers is not None:
        channel_update["subscriber_count"] = resolved_subscribers
    if resolved_video_count is not None:
        channel_update["video_count"] = resolved_video_count

    await supabase_patch(f"youtube_channels?id=eq.{channel_row_id}", channel_update)

    videos_upserted = 0
    for item in items:
        if not isinstance(item, dict):
            continue

        fallback_url = _pick_first(item, ["url", "videoUrl"])
        fallback_url_text = fallback_url if isinstance(fallback_url, str) else None
        video_id = _extract_video_id(fallback_url_text, _pick_first(item, ["videoId", "id"]))
        if not video_id:
            continue

        duration_value = _pick_first(item, ["duration", "lengthText", "length", "durationText"])
        duration_seconds = _parse_duration_seconds(
            _pick_first(item, ["durationSeconds", "lengthSeconds", "durationInSeconds"]) or duration_value
        )

        await _save_youtube_video({
            "channel_id": channel_row_id,
            "video_id": video_id,
            "title": str(_pick_first(item, ["title", "name"]) or f"Video {video_id}"),
            "description": _to_text(_pick_first(item, ["description"])),
            "url": fallback_url_text or f"https://www.youtube.com/watch?v={video_id}",
            "thumbnail": _to_text(_pick_first(item, ["thumbnailUrl", "thumbnail.url"])),
            "views": _to_number(_pick_first(item, ["viewCount", "views", "numberOfViews"])),
            "likes": _to_number(_pick_first(item, ["likes", "likesCount", "likeCount"])),
            "comments_count": _to_number(_pick_first(item, ["numberOfComments", "commentCount", "commentsCount"])),
            "duration": duration_value if isinstance(duration_value, str) else (
                _format_duration_from_seconds(duration_seconds) if duration_seconds is not None else None
            ),
            "duration_seconds": duration_seconds,
            "published_at": _parse_published_at(
                _pick_first(item, ["date", "publishedAt", "uploadDate", "publishedTimeText"])
            ),
            "channel_name": _to_text(_pick_first(item, ["channelName", "channelTitle"]) or body.get("channel_name")),
            "is_short": bool(_pick_first(item, ["isShort", "short"])) or bool(fallback_url_text and "/shorts/" in fallback_url_text),
            "raw_apify_data": item,
            "updated_at": now,
        })
        videos_upserted += 1

    logger.info(f"[youtube] videos_upserted={videos_upserted} channel_row_id={channel_row_id}")


# ── Lifespan ──────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app):
    start_scheduler()
    yield
    shutdown_scheduler()


# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="N-HUB Pipeline",
    description="Webhooks de processamento de conteúdo Instagram para Supabase",
    version="2.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(transcribe_batch_router)
app.include_router(transcribe_batch_router, prefix="/api")


@app.get("/")
@app.get("/health")
@app.get("/api/health")
async def health():
    return {"status": "ok"}


# ── Estáticos ─────────────────────────────────────────────────────────────────
@app.post("/webhook/estaticos")
@app.post("/api/webhook/estaticos")
async def webhook_estaticos(request: Request, background_tasks: BackgroundTasks):
    """
    Apify chama este endpoint quando termina de scraper posts estáticos.
    Processa apenas imagens (type != Video, type != Sidecar).
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    logger.info(f"[webhook] /estaticos recebido — dataset={body.get('resource', {}).get('defaultDatasetId')}")
    logger.info(f"[webhook] /estaticos custom_prompt presente: {'custom_prompt' in body} — valor: '{str(body.get('custom_prompt', ''))[:100]}'")
    logger.info(f"[webhook] /estaticos keys no body: {list(body.keys())}")
    background_tasks.add_task(process_estaticos, body)
    return JSONResponse({"received": True, "flow": "estaticos"})


# ── Carrossel ─────────────────────────────────────────────────────────────────
@app.post("/webhook/carrossel")
@app.post("/api/webhook/carrossel")
async def webhook_carrossel(request: Request, background_tasks: BackgroundTasks):
    """
    Apify chama este endpoint quando termina de scraper posts com carrossel.
    Processa apenas Sidecar; usa Vision API para extrair conteúdo dos slides.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    logger.info(f"[webhook] /carrossel recebido — dataset={body.get('resource', {}).get('defaultDatasetId')}")
    logger.info(f"[webhook] /carrossel custom_prompt presente: {'custom_prompt' in body} — valor: '{str(body.get('custom_prompt', ''))[:100]}'")
    logger.info(f"[webhook] /carrossel keys no body: {list(body.keys())}")
    background_tasks.add_task(process_carrossel, body)
    return JSONResponse({"received": True, "flow": "carrossel"})


# ── Vídeos ────────────────────────────────────────────────────────────────────
@app.post("/webhook/videos")
@app.post("/api/webhook/videos")
async def webhook_videos(request: Request, background_tasks: BackgroundTasks):
    """
    Apify chama este endpoint quando termina de scraper vídeos.
    Baixa áudio, transcreve com Groq Whisper e gera readaptação com Claude.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    logger.info(f"[webhook] /videos recebido — dataset={body.get('resource', {}).get('defaultDatasetId')}")
    logger.info(f"[webhook] /videos custom_prompt presente: {'custom_prompt' in body} — valor: '{str(body.get('custom_prompt', ''))[:100]}'")
    logger.info(f"[webhook] /videos keys no body: {list(body.keys())}")
    background_tasks.add_task(process_videos, body)
    return JSONResponse({"received": True, "flow": "videos"})


# ── Ad Intelligence ──────────────────────────────────────────────────────────
@app.post("/ad-intelligence/collect")
@app.post("/api/ad-intelligence/collect")
async def collect_ads(request: Request, background_tasks: BackgroundTasks):
    """
    Dispara coleta manual de anuncios de um concorrente via Apify.
    Body: {"competitor_id": "uuid", "page_id": "string"}
    Retorna imediatamente — processamento async via webhook do Apify.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    competitor_id = body.get("competitor_id")
    page_id = body.get("page_id")
    max_ads = body.get("max_ads", 50)

    if not competitor_id or not page_id:
        return JSONResponse(
            {"error": "competitor_id and page_id required"},
            status_code=400,
        )

    logger.info(f"[ad-intelligence] collect triggered — competitor={competitor_id}, page={page_id}, max_ads={max_ads}")
    background_tasks.add_task(trigger_collection, competitor_id, page_id, max_ads)
    return JSONResponse({"received": True, "flow": "ad-intelligence", "competitor_id": competitor_id})


@app.post("/webhook/ad-intelligence")
@app.post("/api/webhook/ad-intelligence")
async def webhook_ad_intelligence(request: Request, background_tasks: BackgroundTasks):
    """
    Apify chama este endpoint quando o facebook-ads-scraper termina.
    Processa dataset em background: download, transcricao, analise, persistencia.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    # Log raw body for debugging
    logger.info(f"[webhook] /ad-intelligence raw body: {body}")

    # resource pode vir como string JSON (Apify template substitution) — parsear se necessario
    import json as _json
    resource = body.get("resource", {})
    if isinstance(resource, str):
        try:
            resource = _json.loads(resource)
        except Exception:
            logger.warning(f"[webhook] failed to parse resource string: {resource[:500]}")
            resource = {}
    body["resource"] = resource
    dataset_id = resource.get("defaultDatasetId") if isinstance(resource, dict) else None
    logger.info(f"[webhook] /ad-intelligence parsed — dataset={dataset_id}, resource_type={type(resource).__name__}")
    background_tasks.add_task(process_ad_intelligence_webhook, body)
    return JSONResponse({"received": True, "flow": "ad-intelligence"})


@app.post("/webhook/youtube")
@app.post("/api/webhook/youtube")
async def webhook_youtube(request: Request, background_tasks: BackgroundTasks):
    """
    Apify chama este endpoint quando o scraper do YouTube termina.
    O backend busca o dataset e persiste os videos no Supabase.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    resource = _parse_resource(body.get("resource"))
    body["resource"] = resource
    dataset_id = resource.get("defaultDatasetId") if isinstance(resource, dict) else None
    logger.info(f"[webhook] /youtube recebido — dataset={dataset_id} channel_row_id={body.get('channel_row_id')}")
    background_tasks.add_task(process_youtube_webhook, body)
    return JSONResponse({"received": True, "flow": "youtube"})


@app.post("/instagram/collect")
@app.post("/api/instagram/collect")
async def collect_instagram(request: Request):
    """
    Dispara coleta manual do Instagram via Apify usando webhooks do backend atual.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    direct_urls = body.get("directUrls") or body.get("urls") or []
    if isinstance(direct_urls, str):
        direct_urls = [direct_urls]

    normalized_direct_urls = [
        url.strip()
        for url in direct_urls
        if isinstance(url, str) and url.strip()
    ]

    if not normalized_direct_urls:
        return JSONResponse(
            {"error": "directUrls obrigatorio"},
            status_code=400,
        )

    actor_id = (body.get("actorId") or APIFY_ACTOR_ID or "").strip()
    if not actor_id:
        return JSONResponse(
            {"error": "APIFY_ACTOR_ID nao configurado no backend"},
            status_code=500,
        )

    backend_base_url = _resolve_backend_base_url(request, body.get("backendUrl"))
    if not backend_base_url:
        return JSONResponse(
            {"error": "Nenhum backend publico disponivel para receber os webhooks do Instagram"},
            status_code=500,
        )

    webhook_payload = body.get("webhookPayload") if isinstance(body.get("webhookPayload"), dict) else {}
    webhook_meta = dict(webhook_payload)
    for key in ("profile_id", "client_name", "own_instagram", "source", "custom_prompt"):
        if key not in webhook_meta and body.get(key) is not None:
            webhook_meta[key] = body.get(key)

    payload_template = _build_payload_template(webhook_meta)
    webhooks = [
        {
            "eventTypes": ["ACTOR.RUN.SUCCEEDED"],
            "requestUrl": f"{backend_base_url}/webhook/estaticos",
            "payloadTemplate": payload_template,
        },
        {
            "eventTypes": ["ACTOR.RUN.SUCCEEDED"],
            "requestUrl": f"{backend_base_url}/webhook/videos",
            "payloadTemplate": payload_template,
        },
        {
            "eventTypes": ["ACTOR.RUN.SUCCEEDED"],
            "requestUrl": f"{backend_base_url}/webhook/carrossel",
            "payloadTemplate": payload_template,
        },
    ]
    webhooks_b64 = quote(base64.b64encode(json.dumps(webhooks).encode()).decode(), safe="")

    actor_input = body.get("input") if isinstance(body.get("input"), dict) else {
        "directUrls": normalized_direct_urls,
        "resultsType": body.get("resultsType") or "posts",
        "resultsLimit": _safe_int(body.get("resultsLimit"), len(normalized_direct_urls)),
        "profile_id": body.get("profile_id"),
    }

    if "maxPostsPerUrl" in body:
        actor_input["maxPostsPerUrl"] = _safe_int(body.get("maxPostsPerUrl"), body.get("maxPostsPerUrl"))

    encoded_actor_id = quote(actor_id, safe="~")
    api_url = (
        f"https://api.apify.com/v2/acts/{encoded_actor_id}/runs"
        f"?token={APIFY_TOKEN}&webhooks={webhooks_b64}"
    )

    try:
        resp = await _client.post(
            api_url,
            headers={"Content-Type": "application/json"},
            json=actor_input,
        )
        data = resp.json() if resp.text.strip() else {}
        return JSONResponse(data, status_code=resp.status_code)
    except Exception as exc:
        logger.exception(f"[instagram] erro ao iniciar coleta: {exc}")
        return JSONResponse(
            {"error": "instagram_collect_failed", "detail": str(exc)},
            status_code=500,
        )


@app.post("/youtube/collect")
@app.post("/api/youtube/collect")
async def collect_youtube(request: Request):
    """
    Dispara coleta manual do YouTube via Apify sem depender do apify-proxy.
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    source_type = body.get("source_type") or body.get("sourceType") or "channel"
    youtube_url = (body.get("youtubeUrl") or body.get("youtube_url") or body.get("youtubeChannelUrl") or "").strip()
    if source_type != "video":
        youtube_url = _normalize_youtube_channel_url(youtube_url)
    start_urls = _normalize_start_urls(body.get("startUrls"))
    if not start_urls and youtube_url:
        start_urls = [{"url": youtube_url}]
    elif source_type != "video":
        start_urls = [{"url": _normalize_youtube_channel_url(item["url"])} for item in start_urls]

    if not start_urls:
        return JSONResponse(
            {"error": "youtubeUrl, youtube_url, youtubeChannelUrl ou startUrls sao obrigatorios"},
            status_code=400,
        )

    channel_row_id = body.get("channel_row_id")
    if not channel_row_id:
        return JSONResponse({"error": "channel_row_id obrigatorio"}, status_code=400)

    webhook_meta = {
        "channel_row_id": channel_row_id,
        "channel_name": body.get("channel_name"),
        "channel_url": body.get("channel_url") or youtube_url,
        "source_type": source_type,
        "source_name": body.get("source_name"),
    }

    payload_template = _build_payload_template(webhook_meta)
    requested_callback_url = _normalize_base_url(body.get("youtubeCallbackUrl"))
    backend_base_url = _resolve_backend_base_url(request, body.get("backendUrl"))
    callback_url = (
        requested_callback_url
        or (f"{backend_base_url}/webhook/youtube" if backend_base_url else "")
        or f"{SUPABASE_URL.rstrip('/')}/functions/v1/youtube-callback"
    )
    webhooks = [{
        "eventTypes": ["ACTOR.RUN.SUCCEEDED"],
        "requestUrl": callback_url,
        "payloadTemplate": payload_template,
    }]
    webhooks_b64 = quote(base64.b64encode(json.dumps(webhooks).encode()).decode(), safe="")

    max_results = body.get("maxResults", body.get("resultsLimit", 12))
    max_results_shorts = body.get("maxResultsShorts", 0)
    max_result_streams = body.get("maxResultStreams", 0)

    actor_input = body.get("input") if isinstance(body.get("input"), dict) else {
        "startUrls": start_urls,
        "maxResults": _safe_int(max_results, 12),
        "maxResultsShorts": _safe_int(max_results_shorts, 0),
        "maxResultStreams": _safe_int(max_result_streams, 0),
        "sortVideosBy": body.get("sortVideosBy") or "NEWEST",
        "subtitlesLanguage": body.get("subtitlesLanguage") or "pt",
        "subtitlesFormat": "plaintext",
    }
    if source_type != "video":
        actor_input.setdefault("fromChannelListPage", "videos")

    encoded_actor_id = quote(APIFY_YOUTUBE_ACTOR_ID, safe="~")
    api_url = (
        f"https://api.apify.com/v2/acts/{encoded_actor_id}/runs"
        f"?token={APIFY_TOKEN}&webhooks={webhooks_b64}"
    )

    try:
        resp = await _client.post(
            api_url,
            headers={"Content-Type": "application/json"},
            json=actor_input,
        )
        data = resp.json()
        return JSONResponse(data, status_code=resp.status_code)
    except Exception as exc:
        logger.exception(f"[youtube] erro ao iniciar coleta: {exc}")
        return JSONResponse(
            {"error": "youtube_collect_failed", "detail": str(exc)},
            status_code=500,
        )


@app.post("/roteiro/generate")
@app.post("/api/roteiro/generate")
async def roteiro_generate(request: Request):
    """
    Gera um roteiro de pauta quente usando sinais recentes do banco.
    Body: {"nicho": "...", "formato": "...", "persona": "...", "tom": "..."}
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    nicho = (body.get("nicho") or "").strip()
    formato = (body.get("formato") or "video curto").strip()
    persona = (body.get("persona") or "").strip()
    tom = (body.get("tom") or "").strip()

    if not nicho:
        return JSONResponse({"error": "nicho required"}, status_code=400)

    try:
        result = await generate_roteiro(nicho, formato, persona, tom)
        return JSONResponse(result)
    except Exception as exc:
        logger.exception(f"[roteiro] erro ao gerar roteiro: {exc}")
        return JSONResponse(
            {"error": "roteiro_generation_failed", "detail": str(exc)},
            status_code=500,
        )


@app.post("/bestcontent/rank")
@app.post("/api/bestcontent/rank")
async def bestcontent_rank(request: Request):
    """
    Rankeia uma lista de posts e sugere a melhor adaptacao para a marca.
    Body: {"posts": [...], "marca_contexto": "..."}
    """
    try:
        body = await request.json()
    except Exception:
        body = {}

    posts = body.get("posts") or []
    marca_contexto = (body.get("marca_contexto") or "").strip()

    if not isinstance(posts, list):
        return JSONResponse({"error": "posts must be a list"}, status_code=400)

    try:
        result = await rank_and_curate(posts, marca_contexto)
        return JSONResponse(result)
    except Exception as exc:
        logger.exception(f"[bestcontent] erro ao rankear posts: {exc}")
        return JSONResponse(
            {"error": "bestcontent_rank_failed", "detail": str(exc)},
            status_code=500,
        )


# ── Dev local ─────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
