import json
import logging
import re
import time
from datetime import datetime, timezone

import httpx

from config import (
    ANTHROPIC_API_KEY,
    APIFY_TOKEN,
    GROQ_API_KEY,
    SUPABASE_HEADERS,
    SUPABASE_URL,
    SUPABASE_SERVICE_KEY,
    SUPABASE_ANON,
)
from prompts import SYSTEM_MASTER, SYSTEM_GENERIC

logger = logging.getLogger(__name__)


def resolve_system_prompt(base_prompt: str, custom_prompt: str) -> tuple[str, str]:
    """
    Escolhe o system prompt correto com base no custom_prompt do perfil.

    - Se custom_prompt existe → usa SYSTEM_GENERIC + custom_prompt como identidade
    - Se não → usa o base_prompt original (SYSTEM_MASTER para carrossel/vídeos,
      SYSTEM_ESTATICOS para estáticos)

    Retorna (system_prompt_final, custom_prompt_restante).
    O custom_prompt_restante será "" porque já foi incorporado.
    """
    if custom_prompt and custom_prompt.strip():
        logger.info("[resolve_prompt] Perfil com custom_prompt → usando SYSTEM_GENERIC")
        return SYSTEM_GENERIC, custom_prompt.strip()
    else:
        logger.info("[resolve_prompt] Perfil sem custom_prompt → usando prompt base padrão")
        return base_prompt, ""

# ── HTTP client compartilhado ─────────────────────────────────────────────────
_client = httpx.AsyncClient(timeout=120.0)


async def _transcribe_groq(audio_bytes: bytes, filename: str = "audio.mp4") -> str:
    """Envia o audio para o Groq (Whisper) e retorna a transcricao."""
    headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}
    files = {"file": (filename, audio_bytes, "audio/mpeg")}
    data = {"model": "whisper-large-v3", "language": "pt"}
    resp = await _client.post(
        "https://api.groq.com/openai/v1/audio/transcriptions",
        headers=headers, files=files, data=data,
    )
    resp.raise_for_status()
    return resp.json().get("text", "")


async def _transcribe_groq_auto(audio_bytes: bytes, filename: str = "audio.mp4") -> dict:
    """Transcreve sem forcar idioma para o Whisper detectar automaticamente."""
    headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}
    files = {"file": (filename, audio_bytes, "audio/mpeg")}
    data = {
        "model": "whisper-large-v3",
        "response_format": "verbose_json",
    }
    resp = await _client.post(
        "https://api.groq.com/openai/v1/audio/transcriptions",
        headers=headers,
        files=files,
        data=data,
        timeout=240.0,
    )
    resp.raise_for_status()
    result = resp.json()
    return {
        "text": result.get("text", ""),
        "language": result.get("language", "unknown"),
    }


async def fetch_apify_dataset(dataset_id: str, limit: int | None = None) -> list[dict]:
    """Busca itens do dataset Apify, opcionalmente limitando quantidade."""
    url = f"https://api.apify.com/v2/datasets/{dataset_id}/items?token={APIFY_TOKEN}"
    if limit and limit > 0:
        url += f"&limit={limit}"
    resp = await _client.get(url)
    resp.raise_for_status()
    data = resp.json()
    return data if isinstance(data, list) else []


async def fetch_apify_input(kv_store_id: str) -> dict:
    """Busca o INPUT do key-value store do Apify (usado pelo fluxo carrossel)."""
    url = f"https://api.apify.com/v2/key-value-stores/{kv_store_id}/records/INPUT?token={APIFY_TOKEN}"
    resp = await _client.get(url)
    resp.raise_for_status()
    return resp.json()


# ── Supabase helpers ──────────────────────────────────────────────────────────

async def supabase_get(path: str) -> list[dict]:
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    resp = await _client.get(url, headers=SUPABASE_HEADERS)
    resp.raise_for_status()
    return resp.json()


def _parse_response_json(resp: httpx.Response) -> dict | list | None:
    try:
        return resp.json()
    except Exception:
        return None


def _extract_missing_column_name(error_payload: dict | list | None) -> str | None:
    if not isinstance(error_payload, dict):
        return None

    message = error_payload.get("message")
    if not isinstance(message, str):
        return None

    match = re.search(r"Could not find the '([^']+)' column", message)
    if match:
        return match.group(1)
    return None


async def _supabase_write(method: str, path: str, body: dict) -> dict | list:
    url = f"{SUPABASE_URL}/rest/v1/{path}"
    payload = dict(body)

    while True:
        if not payload:
            logger.warning(f"[_supabase_write] payload vazio apos fallback de schema para {path}")
            return {}

        resp = await _client.request(method, url, headers=SUPABASE_HEADERS, json=payload)
        if resp.status_code < 400:
            if not resp.text.strip():
                return {}
            parsed = _parse_response_json(resp)
            return parsed if parsed is not None else {}

        error_payload = _parse_response_json(resp)
        missing_column = _extract_missing_column_name(error_payload)

        if missing_column and missing_column in payload:
            logger.warning(
                f"[_supabase_write] coluna ausente '{missing_column}' em {path} — removendo campo e tentando novamente"
            )
            payload.pop(missing_column, None)
            continue

        logger.error(f"[_supabase_write] {path} {resp.status_code}: {resp.text}")
        resp.raise_for_status()


async def supabase_post(path: str, body: dict) -> dict | list:
    return await _supabase_write("POST", path, body)


async def supabase_patch(path: str, body: dict) -> dict | list:
    return await _supabase_write("PATCH", path, body)


async def supabase_find_one(table: str, filters: dict[str, str], select: str = "id") -> dict | None:
    url = f"{SUPABASE_URL}/rest/v1/{table}"
    params = {"select": select, "limit": "1"}
    for key, value in filters.items():
        params[key] = f"eq.{value}"

    resp = await _client.get(url, headers=SUPABASE_HEADERS, params=params)
    if resp.status_code >= 400:
        logger.error(f"[supabase_find_one] {table} {resp.status_code}: {resp.text}")
        resp.raise_for_status()

    data = _parse_response_json(resp)
    if isinstance(data, list) and data:
        return data[0]
    return None


async def get_or_create_profile(instagram_handle: str) -> tuple[str, str]:
    """
    Busca o profile no Supabase.
    Se não existir, cria e retorna (id, client_name).
    Retorna (profile_id, client_name).
    """
    rows = await supabase_get(
        f"inspiration_profiles?instagram_handle=eq.{instagram_handle}&select=id,client_name"
    )
    if rows:
        return rows[0]["id"], rows[0].get("client_name", instagram_handle)

    # Criar novo profile
    created = await supabase_post(
        "inspiration_profiles",
        {
            "instagram_handle": instagram_handle,
            "client_name": instagram_handle,
            "own_instagram": instagram_handle,
        },
    )
    if isinstance(created, list):
        created = created[0]
    return created["id"], instagram_handle


async def get_client_name(profile_id: str) -> str:
    rows = await supabase_get(
        f"inspiration_profiles?id=eq.{profile_id}&select=client_name"
    )
    if rows:
        return rows[0].get("client_name", "")
    return ""


async def get_profile_custom_prompt(profile_id: str) -> str:
    """Busca o custom_prompt do perfil direto do Supabase."""
    rows = await supabase_get(
        f"inspiration_profiles?id=eq.{profile_id}&select=custom_prompt"
    )
    if rows:
        return rows[0].get("custom_prompt") or ""
    return ""


async def save_inspiration_post(data: dict) -> str | None:
    """Salva em inspiration_posts. Retorna o id criado/upsertado."""
    profile_id = str(data.get("profile_id") or "").strip()
    post_url = str(data.get("post_url") or "").strip()
    existing = None

    if profile_id and post_url:
        existing = await supabase_find_one(
            "inspiration_posts",
            {"profile_id": profile_id, "post_url": post_url},
            select="id",
        )

    if existing and existing.get("id"):
        result = await supabase_patch(
            f"inspiration_posts?id=eq.{existing['id']}",
            data,
        )
        if isinstance(result, list) and result:
            return result[0].get("id") or existing["id"]
        if isinstance(result, dict):
            return result.get("id") or existing["id"]
        return existing["id"]

    result = await supabase_post("inspiration_posts", data)
    if isinstance(result, list) and result:
        return result[0].get("id")
    if isinstance(result, dict):
        return result.get("id")
    return None


async def save_readapted_post(data: dict):
    """Salva em readapted_posts."""
    inspiration_post_id = str(data.get("inspiration_post_id") or "").strip()
    if not inspiration_post_id:
        logger.warning("[save_readapted_post] inspiration_post_id ausente — pulando save")
        return

    existing = await supabase_find_one(
        "readapted_posts",
        {"inspiration_post_id": inspiration_post_id},
        select="id",
    )

    if existing and existing.get("id"):
        await supabase_patch(f"readapted_posts?id=eq.{existing['id']}", data)
        return

    await supabase_post("readapted_posts", data)


async def mark_profile_scraped(profile_id: str):
    """Atualiza o timestamp da última coleta de um perfil de inspiração."""
    if not profile_id:
        return

    try:
        await supabase_patch(
            f"inspiration_profiles?id=eq.{profile_id}",
            {"last_scraped_at": datetime.now(timezone.utc).isoformat()},
        )
    except Exception as exc:
        logger.warning(f"[mark_profile_scraped] falha ao atualizar profile {profile_id}: {exc}")


async def upload_to_storage(
    file_bytes: bytes,
    storage_path: str,
    content_type: str,
) -> str:
    """Upload bytes to Supabase Storage ad-media bucket. Returns storage path."""
    _auth = SUPABASE_SERVICE_KEY or SUPABASE_ANON
    url = f"{SUPABASE_URL}/storage/v1/object/ad-media/{storage_path}"
    headers = {
        "apikey": _auth,
        "Authorization": f"Bearer {_auth}",
        "Content-Type": content_type,
    }
    resp = await _client.post(url, headers=headers, content=file_bytes)
    # If file already exists, try upsert
    if resp.status_code == 400:
        headers["x-upsert"] = "true"
        resp = await _client.post(url, headers=headers, content=file_bytes)
    resp.raise_for_status()
    return storage_path


# ── Anthropic helpers ─────────────────────────────────────────────────────────

async def call_claude(
    system: str,
    user_message: str,
    model: str,
    max_tokens: int = 2000,
    custom_prompt: str = "",
    image_url: str = "",
    image_bytes: bytes | None = None,
    image_media_type: str = "image/jpeg",
) -> str:
    """Chama a API Anthropic e retorna o texto da resposta."""
    if custom_prompt:
        system = (
            system
            + "\n\n"
            + "=" * 60
            + "\n⚠️ INSTRUÇÃO PERSONALIZADA DO CLIENTE — PRIORIDADE MÁXIMA\n"
            + "=" * 60
            + "\nAs instruções abaixo foram definidas pelo cliente e TÊM PRIORIDADE "
            + "sobre qualquer orientação anterior. Você DEVE adaptar o tom, a abordagem, "
            + "o estilo e o conteúdo da readaptação de acordo com estas instruções. "
            + "Se houver conflito entre o prompt base e estas instruções, siga ESTAS.\n\n"
            + custom_prompt
            + "\n" + "=" * 60
        )
    # Build user content — vision content blocks if image provided (D-09)
    # Prefer base64 (avoids robots.txt / auth issues), fall back to URL
    if image_bytes:
        import base64 as _b64
        user_content = [
            {"type": "image", "source": {"type": "base64", "media_type": image_media_type, "data": _b64.b64encode(image_bytes).decode()}},
            {"type": "text", "text": user_message},
        ]
    elif image_url:
        user_content = [
            {"type": "image", "source": {"type": "url", "url": image_url}},
            {"type": "text", "text": user_message},
        ]
    else:
        user_content = user_message
    headers = {
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    body = {
        "model": model,
        "max_tokens": max_tokens,
        "system": system,
        "messages": [{"role": "user", "content": user_content}],
    }
    resp = await _client.post(
        "https://api.anthropic.com/v1/messages", headers=headers, json=body
    )
    if resp.status_code != 200:
        logger.error(f"[claude] {resp.status_code} — {resp.text}")
    resp.raise_for_status()
    data = resp.json()
    return data["content"][0]["text"]


def parse_llm_json(raw: str) -> dict:
    """Remove markdown fences e parseia JSON da resposta do LLM."""
    cleaned = re.sub(r"```json|```", "", raw).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        # Tentar extrair o primeiro bloco JSON válido do texto bruto
        match = re.search(r"\{[\s\S]*\}", raw)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                pass
        return {"error": "parse_failed", "raw": raw[:500]}


async def parse_with_retry(
    system: str,
    user_message: str,
    model: str,
    image_url: str = "",
    image_bytes: bytes | None = None,
    image_media_type: str = "image/jpeg",
    max_attempts: int = 3,
) -> tuple[dict, bool]:
    """
    Chama Claude e parseia JSON com retry.
    Retorna (parsed_dict, needs_reanalysis).
    needs_reanalysis=True somente apos esgotar todas as tentativas.
    """
    raw = ""
    for attempt in range(1, max_attempts + 1):
        raw = await call_claude(system, user_message, model, image_url=image_url, image_bytes=image_bytes, image_media_type=image_media_type)
        result = parse_llm_json(raw)
        if "error" not in result:
            return result, False
        logger.warning(f"[ad_intelligence] JSON parse failed attempt {attempt}/{max_attempts}")
    return {"error": "parse_failed", "raw": raw[:500]}, True


def to_int(value) -> int:
    if isinstance(value, int):
        return max(0, value)
    if isinstance(value, float):
        return max(0, int(value))
    if isinstance(value, str):
        digits = re.sub(r"[^0-9]", "", value)
        return int(digits) if digits else 0
    return 0


def normalize_text_fields(item: dict, keys: list[str]) -> str:
    for key in keys:
        value = item.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def normalize_caption(item: dict) -> str:
    return normalize_text_fields(item, ["caption", "description", "text", "story", "caption_text"])


def normalize_post_url(item: dict) -> str:
    return normalize_text_fields(item, ["url", "postUrl", "permalink", "shortUrl", "post_url"])


def normalize_owner_username(item: dict) -> str:
    return normalize_text_fields(item, ["ownerUsername", "owner_name", "username", "author"])


def normalize_thumbnail_url(item: dict) -> str:
    return normalize_text_fields(item, ["displayUrl", "thumbnailUrl", "imageUrl", "thumbnail_url"])


def normalize_video_url(item: dict) -> str:
    return normalize_text_fields(item, ["videoUrl", "video_url", "downloadUrl", "mediaUrl"])


def normalize_likes_count(item: dict) -> int:
    return to_int(item.get("likesCount") or item.get("likes") or item.get("likeCount") or item.get("like_count"))


def normalize_comments_count(item: dict) -> int:
    return to_int(item.get("commentsCount") or item.get("comments") or item.get("commentCount") or item.get("comment_count"))


def safe_post_id(item: dict) -> str:
    return (
        item.get("id")
        or item.get("shortCode")
        or item.get("shortcode")
        or item.get("postId")
        or item.get("post_id")
        or str(int(time.time() * 1000))
    )
