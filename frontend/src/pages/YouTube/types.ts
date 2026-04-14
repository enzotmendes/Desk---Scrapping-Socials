export interface YouTubeChannel {
  id: string;
  user_id: string | null;
  source_type: "channel" | "video";
  name: string;
  channel_id: string | null;
  handle: string | null;
  url: string;
  thumbnail: string | null;
  description: string | null;
  subscriber_count: number | null;
  video_count: number | null;
  max_videos: number;
  last_scraped_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface YouTubeVideo {
  id: string;
  channel_id: string;
  video_id: string;
  title: string;
  description: string | null;
  url: string;
  thumbnail: string | null;
  views: number | null;
  likes: number | null;
  comments_count: number | null;
  duration: string | null;
  duration_seconds: number | null;
  published_at: string | null;
  channel_name: string | null;
  is_short: boolean;
  raw_apify_data: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
  transcricao?: string | null;
  transcricao_formatada?: string | null;
  cortes_sugeridos?: unknown;
  hooks_magneticos?: unknown;
}

function getValueByPath(source: Record<string, unknown>, path: string) {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (!current || typeof current !== "object") return null;
    return (current as Record<string, unknown>)[segment];
  }, source);
}

function pickFirstValue(source: Record<string, unknown>, paths: string[]) {
  for (const path of paths) {
    const value = getValueByPath(source, path);
    if (value == null) continue;
    if (typeof value === "string" && value.trim().length === 0) continue;
    return value;
  }

  return null;
}

function normalizeTranscriptText(value: string) {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatSubtitleTimestamp(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const totalSeconds = Math.max(0, Math.floor(value));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }

    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }

  return null;
}

function formatSubtitles(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) return null;

  const lines = value
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const row = entry as Record<string, unknown>;
      const text = pickFirstValue(row, ["text", "content", "subtitle", "caption", "line"]);
      if (typeof text !== "string" || !text.trim()) return null;

      const start = formatSubtitleTimestamp(
        pickFirstValue(row, ["start", "startTime", "offset", "time", "timestamp"]),
      );

      return start ? `[${start}] ${text.trim()}` : text.trim();
    })
    .filter((line): line is string => Boolean(line));

  if (lines.length === 0) return null;
  return normalizeTranscriptText(lines.join("\n"));
}

export function extractYouTubeTranscript(video: Pick<YouTubeVideo, "raw_apify_data" | "transcricao" | "transcricao_formatada">) {
  if (typeof video.transcricao_formatada === "string" && video.transcricao_formatada.trim()) {
    return normalizeTranscriptText(video.transcricao_formatada);
  }

  if (typeof video.transcricao === "string" && video.transcricao.trim()) {
    return normalizeTranscriptText(video.transcricao);
  }

  const raw = video.raw_apify_data;
  if (!raw || typeof raw !== "object") return null;

  const subtitles = formatSubtitles(pickFirstValue(raw, ["subtitles", "transcript", "captions"]));
  if (subtitles) return subtitles;

  const transcript = pickFirstValue(raw, [
    "transcricao_formatada",
    "transcricao",
    "transcription",
    "translatedText",
    "text",
    "description",
  ]);

  if (typeof transcript === "string" && transcript.trim()) {
    return normalizeTranscriptText(transcript);
  }

  return null;
}

export function normalizeYouTubeChannelUrl(input: string) {
  const cleaned = input.trim();
  if (!cleaned) return "";

  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (cleaned.startsWith("www.")) return `https://${cleaned}`;
  if (cleaned.startsWith("youtube.com/") || cleaned.startsWith("m.youtube.com/") || cleaned.startsWith("youtu.be/")) {
    return `https://${cleaned}`;
  }
  if (cleaned.startsWith("@")) return `https://www.youtube.com/${cleaned}`;
  if (cleaned.startsWith("channel/") || cleaned.startsWith("c/") || cleaned.startsWith("user/")) {
    return `https://www.youtube.com/${cleaned}`;
  }
  if (/^UC[\w-]{10,}$/i.test(cleaned)) {
    return `https://www.youtube.com/channel/${cleaned}`;
  }

  return `https://www.youtube.com/@${cleaned.replace(/^@/, "")}`;
}

export function normalizeYouTubeVideoUrl(input: string) {
  const cleaned = input.trim();
  if (!cleaned) return "";

  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (cleaned.startsWith("www.") || cleaned.startsWith("youtube.com/") || cleaned.startsWith("youtu.be/")) {
    return `https://${cleaned}`;
  }
  if (/^[a-zA-Z0-9_-]{11}$/.test(cleaned)) {
    return `https://www.youtube.com/watch?v=${cleaned}`;
  }

  return cleaned;
}

export function extractVideoIdFromUrl(url: string | null) {
  if (!url) return null;

  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes("youtu.be")) {
      return parsed.pathname.replace(/^\/+/, "") || null;
    }

    const fromQuery = parsed.searchParams.get("v");
    if (fromQuery) return fromQuery;

    const shortsMatch = parsed.pathname.match(/\/shorts\/([^/]+)/i);
    if (shortsMatch) return shortsMatch[1];
  } catch {
    return null;
  }

  return null;
}

export function getChannelSubtitle(channel: YouTubeChannel) {
  if (channel.source_type === "video") {
    return "Video especifico";
  }
  return channel.handle || channel.channel_id || channel.url;
}

export function getYouTubeSourceLabel(channel: YouTubeChannel) {
  return channel.source_type === "video" ? "Video especifico" : "Canal";
}

export function formatCompactNumber(value: number | null) {
  if (value == null) return "--";

  return new Intl.NumberFormat("pt-BR", {
    notation: "compact",
    maximumFractionDigits: value >= 1000 ? 1 : 0,
  }).format(value);
}

export function formatDate(value: string | null) {
  if (!value) return "--";

  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) return "--";

  return parsed.toLocaleDateString("pt-BR");
}

export function isYouTubeSchemaMissingError(error: unknown) {
  if (!error || typeof error !== "object") return false;

  const maybeError = error as { code?: string; message?: string };
  return (
    maybeError.code === "PGRST205" ||
    maybeError.message?.includes("youtube_channels") === true ||
    maybeError.message?.includes("youtube_videos") === true
  );
}
