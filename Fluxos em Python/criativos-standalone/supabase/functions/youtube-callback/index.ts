import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const apifyToken = Deno.env.get("APIFY_TOKEN")!;

const supabaseAdmin = createClient(supabaseUrl, supabaseKey);

function getValueByPath(source: Record<string, unknown>, path: string) {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (!current || typeof current !== "object") return null;
    return (current as Record<string, unknown>)[segment];
  }, source);
}

function pickFirst(source: Record<string, unknown>, paths: string[]) {
  for (const path of paths) {
    const value = getValueByPath(source, path);
    if (value === undefined || value === null) continue;
    if (typeof value === "string" && value.trim().length === 0) continue;
    return value;
  }

  return null;
}

function toText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }

  if (typeof value !== "string") return null;

  const normalized = value.trim().toLowerCase().replace(/,/g, "");
  if (!normalized) return null;

  const suffixMatch = normalized.match(/(-?\d+(?:\.\d+)?)\s*([kmb])/i);
  if (suffixMatch) {
    const multiplier = { k: 1_000, m: 1_000_000, b: 1_000_000_000 }[
      suffixMatch[2].toLowerCase() as "k" | "m" | "b"
    ];
    return Math.round(Number(suffixMatch[1]) * multiplier);
  }

  const digits = normalized.replace(/[^0-9.-]/g, "");
  if (!digits) return null;

  const parsed = Number(digits);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
}

function formatDurationFromSeconds(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainingSeconds = safe % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
  }

  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}

function parseDurationSeconds(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value);
  }

  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(":").map((part) => Number(part));
  if (parts.some((part) => !Number.isFinite(part))) return null;

  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }

  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }

  return null;
}

function parsePublishedAt(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const milliseconds = value > 1_000_000_000_000 ? value : value * 1000;
    return new Date(milliseconds).toISOString();
  }

  if (typeof value !== "string") return null;

  const trimmed = value.trim();
  if (!trimmed) return null;

  const cleaned = trimmed
    .replace(/^streamed\s+/i, "")
    .replace(/^premiered\s+/i, "")
    .replace(/^updated\s+/i, "");

  const directDate = new Date(cleaned);
  if (!Number.isNaN(directDate.valueOf())) {
    return directDate.toISOString();
  }

  const relativeMatch = cleaned.match(/(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i);
  if (!relativeMatch) return null;

  const amount = Number(relativeMatch[1]);
  const unit = relativeMatch[2].toLowerCase();
  const date = new Date();

  if (unit === "second") date.setSeconds(date.getSeconds() - amount);
  if (unit === "minute") date.setMinutes(date.getMinutes() - amount);
  if (unit === "hour") date.setHours(date.getHours() - amount);
  if (unit === "day") date.setDate(date.getDate() - amount);
  if (unit === "week") date.setDate(date.getDate() - amount * 7);
  if (unit === "month") date.setMonth(date.getMonth() - amount);
  if (unit === "year") date.setFullYear(date.getFullYear() - amount);

  return date.toISOString();
}

function extractVideoId(url: string | null, fallback: unknown) {
  if (typeof fallback === "string" && fallback.trim().length > 0) {
    return fallback.trim();
  }

  if (!url) return null;

  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("youtu.be")) {
      return parsed.pathname.replace(/^\/+/, "") || null;
    }

    if (parsed.searchParams.get("v")) {
      return parsed.searchParams.get("v");
    }

    const shortsMatch = parsed.pathname.match(/\/shorts\/([^/]+)/i);
    if (shortsMatch) return shortsMatch[1];
  } catch {
    return null;
  }

  return null;
}

function parseResource(rawResource: unknown) {
  if (!rawResource) return {};
  if (typeof rawResource === "object") return rawResource as Record<string, unknown>;

  if (typeof rawResource === "string") {
    try {
      return JSON.parse(rawResource) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  return {};
}

async function fetchApifyDataset(datasetId: string) {
  const url = `https://api.apify.com/v2/datasets/${datasetId}/items?token=${apifyToken}&clean=true&format=json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Erro ao buscar dataset ${datasetId} no Apify`);
  }

  const data = await response.json();
  return Array.isArray(data) ? data : [];
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const resource = parseResource(body.resource);
    const datasetId = typeof resource.defaultDatasetId === "string" ? resource.defaultDatasetId : null;
    const channelRowId = typeof body.channel_row_id === "string" ? body.channel_row_id : null;
    const sourceType = body.source_type === "video" ? "video" : "channel";
    const sourceName = toText(body.source_name);

    if (!datasetId || !channelRowId) {
      return new Response(
        JSON.stringify({ success: false, error: "datasetId e channel_row_id sao obrigatorios" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const items = await fetchApifyDataset(datasetId);
    const now = new Date().toISOString();
    const firstItem = (items[0] ?? {}) as Record<string, unknown>;

    const channelUpdate: Record<string, unknown> = {
      last_scraped_at: now,
      updated_at: now,
    };

    const resolvedChannelId = pickFirst(firstItem, ["channelId", "channelID"]);
    const resolvedHandle = pickFirst(firstItem, ["channelHandle", "channelUsername"]);
    const resolvedName = pickFirst(firstItem, ["channelName", "channelTitle"]);
    const resolvedUrl = pickFirst(firstItem, ["channelUrl"]);
    const resolvedThumbnail = pickFirst(firstItem, [
      "channelThumbnail",
      "channelThumbnailUrl",
      "channelAvatarUrl",
      "channel.avatarUrl",
      "thumbnailUrl",
      "thumbnail.url",
    ]);
    const resolvedDescription = pickFirst(firstItem, ["channelDescription", "channel.description", "description"]);
    const resolvedSubscribers = toNumber(
      pickFirst(firstItem, [
        "numberOfSubscribers",
        "subscriberCount",
        "subscribers",
        "channelSubscriberCount",
      ]),
    );
    const resolvedVideoCount = toNumber(
      pickFirst(firstItem, ["numberOfVideos", "videoCount", "channelVideoCount"]),
    );

    if (typeof resolvedChannelId === "string") channelUpdate.channel_id = resolvedChannelId;
    channelUpdate.source_type = sourceType;
    if (toText(resolvedHandle)) channelUpdate.handle = toText(resolvedHandle);
    if (sourceType === "video") {
      if (sourceName) channelUpdate.name = sourceName;
    } else if (toText(resolvedName)) {
      channelUpdate.name = toText(resolvedName);
    }
    if (toText(resolvedUrl)) channelUpdate.url = toText(resolvedUrl);
    if (toText(resolvedThumbnail)) channelUpdate.thumbnail = toText(resolvedThumbnail);
    if (toText(resolvedDescription)) channelUpdate.description = toText(resolvedDescription);
    if (resolvedSubscribers !== null) channelUpdate.subscriber_count = resolvedSubscribers;
    if (resolvedVideoCount !== null) channelUpdate.video_count = resolvedVideoCount;

    const { error: channelError } = await supabaseAdmin
      .from("youtube_channels")
      .update(channelUpdate)
      .eq("id", channelRowId);

    if (channelError) {
      throw new Error(channelError.message);
    }

    const videos = items
      .map((item) => {
        const row = item as Record<string, unknown>;
        const fallbackUrl = typeof pickFirst(row, ["url", "videoUrl"]) === "string"
          ? pickFirst(row, ["url", "videoUrl"]) as string
          : null;
        const videoId = extractVideoId(fallbackUrl, pickFirst(row, ["videoId", "id"]));
        if (!videoId) return null;

        const durationValue = pickFirst(row, ["duration", "lengthText", "length", "durationText"]);
        const durationSeconds = parseDurationSeconds(
          pickFirst(row, ["durationSeconds", "lengthSeconds", "durationInSeconds"]) ?? durationValue,
        );

        return {
          channel_id: channelRowId,
          video_id: videoId,
          title: String(pickFirst(row, ["title", "name"]) ?? `Video ${videoId}`),
          description: toText(pickFirst(row, ["description"])),
          url: fallbackUrl ?? `https://www.youtube.com/watch?v=${videoId}`,
          thumbnail: toText(pickFirst(row, ["thumbnailUrl", "thumbnail.url"])),
          views: toNumber(pickFirst(row, ["viewCount", "views", "numberOfViews"])),
          likes: toNumber(pickFirst(row, ["likes", "likesCount", "likeCount"])),
          comments_count: toNumber(
            pickFirst(row, ["numberOfComments", "commentCount", "commentsCount"]),
          ),
          duration:
            typeof durationValue === "string"
              ? durationValue
              : durationSeconds !== null
                ? formatDurationFromSeconds(durationSeconds)
                : null,
          duration_seconds: durationSeconds,
          published_at: parsePublishedAt(
            pickFirst(row, ["date", "publishedAt", "uploadDate", "publishedTimeText"]),
          ),
          channel_name: toText(
            pickFirst(row, ["channelName", "channelTitle"]) ?? body.channel_name ?? null,
          ),
          is_short:
            Boolean(pickFirst(row, ["isShort", "short"])) ||
            Boolean(fallbackUrl && fallbackUrl.includes("/shorts/")),
          raw_apify_data: row,
          updated_at: now,
        };
      })
      .filter((item): item is Record<string, unknown> => item !== null);

    if (videos.length > 0) {
      const { error: videosError } = await supabaseAdmin
        .from("youtube_videos")
        .upsert(videos, { onConflict: "channel_id,video_id" });

      if (videosError) {
        throw new Error(videosError.message);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        dataset_id: datasetId,
        channel_row_id: channelRowId,
        videos_upserted: videos.length,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("[youtube-callback]", error);
    return new Response(
      JSON.stringify({ success: false, error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
