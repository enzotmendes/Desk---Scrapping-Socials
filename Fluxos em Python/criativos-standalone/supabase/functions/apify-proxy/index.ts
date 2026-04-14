import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function escJson(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

function buildPayloadTemplate(payload: Record<string, unknown>) {
  const parts: string[] = ['"resource": {{resource}}'];

  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) continue;

    if (value === null) {
      parts.push(`"${key}": null`);
      continue;
    }

    if (typeof value === "number" || typeof value === "boolean") {
      parts.push(`"${key}": ${value}`);
      continue;
    }

    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    parts.push(`"${key}": "${escJson(serialized)}"`);
  }

  return `{${parts.join(", ")}}`;
}

function normalizeStartUrls(startUrls: unknown): { url: string }[] {
  if (!Array.isArray(startUrls)) return [];

  return startUrls
    .map((item) => {
      if (typeof item === "string") {
        return { url: item.trim() };
      }

      if (
        item &&
        typeof item === "object" &&
        "url" in item &&
        typeof (item as { url?: unknown }).url === "string"
      ) {
        return { url: (item as { url: string }).url.trim() };
      }

      return null;
    })
    .filter((item): item is { url: string } => !!item && item.url.length > 0);
}

function normalizeYouTubeChannelUrl(url: string) {
  const trimmed = url.trim();
  if (!trimmed) return trimmed;

  try {
    const parsed = new URL(trimmed);
    const path = parsed.pathname.replace(/\/+$/, "");
    if (path.endsWith("/videos") || path.endsWith("/shorts") || path.endsWith("/streams")) {
      return trimmed;
    }

    parsed.pathname = path ? `${path}/videos` : "/videos";
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function normalizeBaseUrl(value: string | null | undefined) {
  return value?.trim().replace(/\/+$/, "") ?? "";
}

function isPrivateHostname(hostname: string) {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower === "127.0.0.1" || lower === "::1") return true;
  if (lower.endsWith(".local")) return true;
  if (/^10\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  return false;
}

function isPublicBaseUrl(value: string | null | undefined) {
  const normalized = normalizeBaseUrl(value);
  if (!normalized) return false;

  try {
    const parsed = new URL(normalized);
    return !isPrivateHostname(parsed.hostname);
  } catch {
    return false;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const token = Deno.env.get("APIFY_TOKEN");
    const defaultActorId = Deno.env.get("APIFY_ACTOR_ID");
    const youtubeActorId = Deno.env.get("APIFY_YOUTUBE_ACTOR_ID") ?? "streamers/youtube-scraper";
    const webhookStaticos = Deno.env.get("N8N_WEBHOOK_ESTATICOS");
    const webhookVideos = Deno.env.get("N8N_WEBHOOK_VIDEOS");
    const webhookCarrossel = Deno.env.get("N8N_WEBHOOK_CARROSSEL");
    const envBackendBase = normalizeBaseUrl(Deno.env.get("BACKEND_URL"));
    const envYoutubeCallbackUrl = normalizeBaseUrl(Deno.env.get("YOUTUBE_CALLBACK_URL"));

    if (!token) {
      return new Response(
        JSON.stringify({ error: "APIFY_TOKEN nao configurado no servidor" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const requestBody = await req.json();
    const {
      actorId: requestedActorId,
      scraperType,
      input,
      webhookPayload,
      backendUrl: requestedBackendUrl,
      youtubeCallbackUrl: requestedYoutubeCallbackUrl,
      ...rest
    } = requestBody;

    const webhookMeta =
      webhookPayload && typeof webhookPayload === "object"
        ? webhookPayload as Record<string, unknown>
        : {};
    const requestedBackendBase =
      typeof requestedBackendUrl === "string" ? normalizeBaseUrl(requestedBackendUrl) : "";
    const backendBase = isPublicBaseUrl(requestedBackendBase)
      ? requestedBackendBase
      : envBackendBase;
    const defaultYoutubeCallbackUrl = backendBase
      ? `${backendBase}/webhook/youtube`
      : envYoutubeCallbackUrl || (supabaseUrl ? `${normalizeBaseUrl(supabaseUrl)}/functions/v1/youtube-callback` : "");
    const resolvedYoutubeCallbackUrl = normalizeBaseUrl(
      typeof requestedYoutubeCallbackUrl === "string"
        ? requestedYoutubeCallbackUrl
        : defaultYoutubeCallbackUrl,
    );

    let actorId = requestedActorId as string | undefined;
    let actorInput: Record<string, unknown>;
    const webhooks: { eventTypes: string[]; requestUrl: string; payloadTemplate: string }[] = [];

    if (scraperType === "youtube") {
      actorId ??= youtubeActorId;

      if (!resolvedYoutubeCallbackUrl) {
        return new Response(
          JSON.stringify({ error: "YOUTUBE_CALLBACK_URL nao configurado no servidor" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const youtubeSourceType =
        webhookMeta.source_type === "video" || rest.source_type === "video" || rest.sourceType === "video"
          ? "video"
          : "channel";
      const inputOverride =
        input && typeof input === "object"
          ? input as Record<string, unknown>
          : null;

      const youtubeUrl =
        typeof rest.youtubeUrl === "string"
          ? rest.youtubeUrl.trim()
          : typeof rest.youtubeChannelUrl === "string"
            ? rest.youtubeChannelUrl.trim()
            : "";
      const normalizedYoutubeUrl =
        youtubeSourceType === "video" ? youtubeUrl : normalizeYouTubeChannelUrl(youtubeUrl);
      const startUrls =
        normalizeStartUrls(inputOverride?.startUrls ?? rest.startUrls).length > 0
          ? normalizeStartUrls(inputOverride?.startUrls ?? rest.startUrls).map((entry) => ({
              url: youtubeSourceType === "video" ? entry.url : normalizeYouTubeChannelUrl(entry.url),
            }))
          : normalizedYoutubeUrl
            ? [{ url: normalizedYoutubeUrl }]
            : [];

      if (startUrls.length === 0) {
        return new Response(
          JSON.stringify({ error: "youtubeUrl, youtubeChannelUrl ou startUrls e obrigatorio para o scraper de YouTube" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const maxResults = Number(rest.maxResults ?? rest.resultsLimit ?? 12);
      const maxResultsShorts = Number(rest.maxResultsShorts ?? 0);
      const maxResultStreams = Number(rest.maxResultStreams ?? 0);

      actorInput = inputOverride ?? {
        startUrls,
        maxResults: Number.isFinite(maxResults) ? maxResults : 12,
        maxResultsShorts: Number.isFinite(maxResultsShorts) ? maxResultsShorts : 0,
        maxResultStreams: Number.isFinite(maxResultStreams) ? maxResultStreams : 0,
        sortVideosBy: rest.sortVideosBy ?? "NEWEST",
        subtitlesLanguage: rest.subtitlesLanguage ?? "pt",
        subtitlesFormat: "plaintext",
      };
      if (youtubeSourceType !== "video" && !("fromChannelListPage" in actorInput)) {
        actorInput.fromChannelListPage = "videos";
      }

      if (Object.keys(webhookMeta).length > 0) {
        const payloadTemplate = buildPayloadTemplate(webhookMeta);
        webhooks.push({
          eventTypes: ["ACTOR.RUN.SUCCEEDED"],
          requestUrl: resolvedYoutubeCallbackUrl,
          payloadTemplate,
        });
      }
    } else {
      actorId ??= defaultActorId ?? undefined;

      if (!actorId) {
        return new Response(
          JSON.stringify({ error: "APIFY_ACTOR_ID nao configurado no servidor" }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const {
        directUrls,
        resultsType,
        resultsLimit,
        maxPostsPerUrl,
        profile_id,
      } = rest;

      console.log("[apify-proxy] webhookPayload recebido:", JSON.stringify(webhookMeta));
      console.log(
        "[apify-proxy] custom_prompt presente:",
        !!webhookMeta.custom_prompt,
        "valor:",
        String(webhookMeta.custom_prompt || "").substring(0, 100),
      );

      if (Object.keys(webhookMeta).length > 0) {
        const payloadTemplate = buildPayloadTemplate(webhookMeta);
        const instagramWebhookStaticos = backendBase ? `${backendBase}/webhook/estaticos` : webhookStaticos;
        const instagramWebhookVideos = backendBase ? `${backendBase}/webhook/videos` : webhookVideos;
        const instagramWebhookCarrossel = backendBase ? `${backendBase}/webhook/carrossel` : webhookCarrossel;

        if (instagramWebhookStaticos) {
          webhooks.push({
            eventTypes: ["ACTOR.RUN.SUCCEEDED"],
            requestUrl: instagramWebhookStaticos,
            payloadTemplate,
          });
        }
        if (instagramWebhookVideos) {
          webhooks.push({
            eventTypes: ["ACTOR.RUN.SUCCEEDED"],
            requestUrl: instagramWebhookVideos,
            payloadTemplate,
          });
        }
        if (instagramWebhookCarrossel) {
          webhooks.push({
            eventTypes: ["ACTOR.RUN.SUCCEEDED"],
            requestUrl: instagramWebhookCarrossel,
            payloadTemplate,
          });
        }

        if (webhooks.length === 0) {
          return new Response(
            JSON.stringify({ error: "Nenhum webhook de retorno configurado para o scraper de Instagram" }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }

      actorInput = {
        directUrls,
        resultsType,
        resultsLimit,
        profile_id,
      };

      if (maxPostsPerUrl !== undefined) {
        actorInput.maxPostsPerUrl = maxPostsPerUrl;
      }
    }

    const encodedActorId = encodeURIComponent(actorId).replace(/%7E/g, "~");
    let apiUrl = `https://api.apify.com/v2/acts/${encodedActorId}/runs?token=${token}`;
    if (webhooks.length > 0) {
      apiUrl += `&webhooks=${encodeURIComponent(btoa(JSON.stringify(webhooks)))}`;
    }

    const res = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(actorInput),
    });

    const data = await res.json();

    return new Response(JSON.stringify(data), {
      status: res.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[apify-proxy]", err);
    return new Response(
      JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
