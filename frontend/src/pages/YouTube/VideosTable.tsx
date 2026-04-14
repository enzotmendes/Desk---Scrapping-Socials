import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { ChevronRight, ExternalLink, Loader2, Search, Youtube } from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import type { YouTubeVideo } from "./types";
import {
  extractVideoIdFromUrl,
  extractYouTubeTranscript,
  formatCompactNumber,
  formatDate,
  isYouTubeSchemaMissingError,
} from "./types";

interface Props {
  channelId: string;
}

type SectionKey = "transcricao" | "cortes" | "hooks";

export default function VideosTable({ channelId }: Props) {
  const [videos, setVideos] = useState<YouTubeVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedVideoId, setExpandedVideoId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [openSections, setOpenSections] = useState<Record<string, Record<SectionKey, boolean>>>({});

  const toggleSection = (videoId: string, key: SectionKey) => {
    setOpenSections((prev) => ({
      ...prev,
      [videoId]: {
        transcricao: prev[videoId]?.transcricao ?? false,
        cortes: prev[videoId]?.cortes ?? false,
        hooks: prev[videoId]?.hooks ?? false,
        [key]: !(prev[videoId]?.[key] ?? false),
      },
    }));
  };

  const getSectionOpen = (videoId: string, key: SectionKey) => {
    return openSections[videoId]?.[key] ?? false;
  };

  const parseJsonLike = (value: unknown) => {
    if (!value) return null;
    if (typeof value === "object") return value;
    if (typeof value === "string") {
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    }
    return null;
  };

  useEffect(() => {
    const fetchVideos = async () => {
      setLoading(true);
      try {
        setSchemaMissing(false);
        const { data, error } = await supabase
          .from("youtube_videos")
          .select("*")
          .eq("channel_id", channelId)
          .order("published_at", { ascending: false, nullsFirst: false });

        if (error) throw error;
        setVideos((data || []) as YouTubeVideo[]);
      } catch (error) {
        if (isYouTubeSchemaMissingError(error)) {
          setSchemaMissing(true);
          setVideos([]);
        } else {
          const message = error instanceof Error ? error.message : "Erro ao buscar videos";
          toast.error(message);
        }
      } finally {
        setLoading(false);
      }
    };

    fetchVideos();
  }, [channelId]);

  const filteredVideos = videos.filter((video) => {
    const query = search.toLowerCase();
    const transcript = extractYouTubeTranscript(video)?.toLowerCase() || "";
    return (
      video.title.toLowerCase().includes(query) ||
      (video.description || "").toLowerCase().includes(query) ||
      (video.channel_name || "").toLowerCase().includes(query) ||
      transcript.includes(query)
    );
  });

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--text-3)" }} />
      </div>
    );
  }

  if (videos.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center"
          style={{ background: "var(--surface)" }}
        >
          <Youtube className="w-4 h-4" style={{ color: "var(--text-3)" }} />
        </div>
        <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
          {schemaMissing ? "A tabela de videos do YouTube ainda nao existe no banco." : "Nenhum video encontrado para esta fonte."}
        </p>
      </div>
    );
  }

  return (
    <>
      <div style={{ marginBottom: 24 }} className="relative">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none"
          style={{ color: "var(--text-3)" }}
        />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Buscar por titulo ou descricao..."
          className="pl-10 h-10 text-sm border-0 focus-visible:ring-1"
          style={{
            background: "var(--surface)",
            color: "var(--text-1)",
            borderRadius: "0.75rem",
            border: "1px solid var(--border)",
          }}
        />
      </div>

      <div className="table-wrap">
        {filteredVideos.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <Youtube className="w-4 h-4" style={{ color: "var(--text-3)" }} />
            <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
              Nenhum video encontrado.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Video</th>
                  <th>Views</th>
                  <th>Likes</th>
                  <th>Duracao</th>
                  <th>Publicado</th>
                  <th style={{ width: 40 }}></th>
                </tr>
              </thead>
              <tbody>
                {filteredVideos.map((video) => {
                  const isExpanded = expandedVideoId === video.id;
                  const videoId = extractVideoIdFromUrl(video.url) || video.video_id;
                  const embedUrl = videoId ? `https://www.youtube.com/embed/${videoId}` : null;

                  return (
                    <FragmentRow
                      key={video.id}
                      isExpanded={isExpanded}
                      onToggle={() => setExpandedVideoId(isExpanded ? null : video.id)}
                      summaryRow={(
                        <>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                              <div
                                style={{
                                  width: 72,
                                  height: 40,
                                  borderRadius: 10,
                                  overflow: "hidden",
                                  background: "var(--surface)",
                                  flexShrink: 0,
                                }}
                              >
                                {video.thumbnail ? (
                                  <img
                                    src={video.thumbnail}
                                    alt={video.title}
                                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                                  />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center">
                                    <Youtube className="w-4 h-4" style={{ color: "var(--text-3)" }} />
                                  </div>
                                )}
                              </div>
                              <div style={{ minWidth: 0 }}>
                                <div className="td-text" style={{ fontWeight: 600 }}>
                                  {video.title}
                                </div>
                                <div style={{ color: "var(--text-3)", fontSize: 12, marginTop: 4 }}>
                                  {video.is_short ? "Short" : "Video"}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>{formatCompactNumber(video.views)}</td>
                          <td>{formatCompactNumber(video.likes)}</td>
                          <td>{video.duration || "--"}</td>
                          <td>{formatDate(video.published_at)}</td>
                          <td style={{ textAlign: "center" }}>
                            <ChevronRight
                              className="w-4 h-4 inline-block transition-transform"
                              style={{
                                color: "var(--text-3)",
                                transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
                              }}
                            />
                          </td>
                        </>
                      )}
                    >
                      <td colSpan={6} className="p-0" style={{ borderTop: "1px solid var(--border)" }}>
                        <div className="p-5" style={{ display: "grid", gap: 16 }}>
                          {embedUrl ? (
                            <div
                              style={{
                                width: "100%",
                                maxWidth: 720,
                                aspectRatio: "16 / 9",
                                borderRadius: 16,
                                overflow: "hidden",
                                border: "1px solid var(--border)",
                                background: "var(--surface)",
                              }}
                            >
                              <iframe
                                title={video.title}
                                src={embedUrl}
                                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                allowFullScreen
                                style={{ width: "100%", height: "100%", border: "none" }}
                              />
                            </div>
                          ) : null}

                          {(() => {
                            const transcricaoFormatada = extractYouTubeTranscript(video);
                            const cortesRaw = parseJsonLike((video as any).cortes_sugeridos);
                            const hooksRaw = parseJsonLike((video as any).hooks_magneticos);
                            const cortesList = Array.isArray(cortesRaw)
                              ? cortesRaw
                              : (cortesRaw as any)?.top_cortes;

                            return (
                              <div style={{ display: "grid", gap: 12 }}>
                                {transcricaoFormatada ? (
                                  <div className="rounded-xl" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
                                    <button
                                      className="btn-ghost"
                                      onClick={() => toggleSection(video.id, "transcricao")}
                                      style={{ width: "100%", justifyContent: "space-between", padding: "12px 14px", fontSize: 13 }}
                                    >
                                      Transcricao
                                      <ChevronRight
                                        className="w-4 h-4 inline-block transition-transform"
                                        style={{ transform: getSectionOpen(video.id, "transcricao") ? "rotate(90deg)" : "rotate(0deg)" }}
                                      />
                                    </button>
                                    {getSectionOpen(video.id, "transcricao") ? (
                                      <div style={{ padding: "0 14px 14px", fontSize: 13, color: "var(--text-2)", whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
                                        {transcricaoFormatada}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}

                                {Array.isArray(cortesList) && cortesList.length > 0 ? (
                                  <div className="rounded-xl" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
                                    <button
                                      className="btn-ghost"
                                      onClick={() => toggleSection(video.id, "cortes")}
                                      style={{ width: "100%", justifyContent: "space-between", padding: "12px 14px", fontSize: 13 }}
                                    >
                                      Cortes sugeridos
                                      <ChevronRight
                                        className="w-4 h-4 inline-block transition-transform"
                                        style={{ transform: getSectionOpen(video.id, "cortes") ? "rotate(90deg)" : "rotate(0deg)" }}
                                      />
                                    </button>
                                    {getSectionOpen(video.id, "cortes") ? (
                                      <div style={{ padding: "0 14px 14px", display: "grid", gap: 10 }}>
                                        {cortesList.map((corte: any, index: number) => (
                                          <div key={index} style={{ fontSize: 13, color: "var(--text-2)", lineHeight: 1.6 }}>
                                            <div style={{ fontWeight: 600, color: "var(--text-1)" }}>Corte {corte.ordem ?? index + 1}</div>
                                            <div>{(corte.timestamp_inicio || "--") + " \u2192 " + (corte.timestamp_fim || "--")}</div>
                                            {corte.hook_sugerido ? <div>Hook: {corte.hook_sugerido}</div> : null}
                                            {corte.instrucao_editor ? <div>Editor: {corte.instrucao_editor}</div> : null}
                                          </div>
                                        ))}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}

                                {hooksRaw && typeof hooksRaw === "object" ? (
                                  <div className="rounded-xl" style={{ background: "var(--surface)", border: "1px solid var(--border)" }}>
                                    <button
                                      className="btn-ghost"
                                      onClick={() => toggleSection(video.id, "hooks")}
                                      style={{ width: "100%", justifyContent: "space-between", padding: "12px 14px", fontSize: 13 }}
                                    >
                                      Hooks magneticos
                                      <ChevronRight
                                        className="w-4 h-4 inline-block transition-transform"
                                        style={{ transform: getSectionOpen(video.id, "hooks") ? "rotate(90deg)" : "rotate(0deg)" }}
                                      />
                                    </button>
                                    {getSectionOpen(video.id, "hooks") ? (
                                      <div style={{ padding: "0 14px 14px", display: "grid", gap: 8, fontSize: 13, color: "var(--text-2)" }}>
                                        {(["engajamento", "autoridade", "conexao", "conversao"] as const).map((key) => {
                                          const list = (hooksRaw as any)[key] as string[] | undefined;
                                          if (!list || list.length === 0) return null;
                                          return (
                                            <div key={key}>
                                              <div style={{ fontWeight: 600, color: "var(--text-1)", marginBottom: 4 }}>
                                                {key.charAt(0).toUpperCase() + key.slice(1)}
                                              </div>
                                              <ul style={{ paddingLeft: 18, margin: 0, display: "grid", gap: 4 }}>
                                                {list.map((item, idx) => (
                                                  <li key={idx}>{item}</li>
                                                ))}
                                              </ul>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })()}

                          <div
                            className="rounded-xl p-4"
                            style={{
                              background: "var(--surface)",
                              border: "1px solid var(--border)",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: 12,
                                marginBottom: 12,
                              }}
                            >
                              <div>
                                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)" }}>
                                  {video.title}
                                </div>
                                <div style={{ color: "var(--text-3)", fontSize: 12, marginTop: 4 }}>
                                  {formatCompactNumber(video.views)} views · {formatDate(video.published_at)}
                                </div>
                              </div>
                              <a
                                href={video.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-sm font-medium transition-opacity hover:opacity-70"
                                style={{ color: "var(--accent)" }}
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Abrir no YouTube
                              </a>
                            </div>

                            {video.description ? (
                              <p style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.65 }}>
                                {video.description}
                              </p>
                            ) : extractYouTubeTranscript(video) ? (
                              <p style={{ color: "var(--text-3)", fontSize: 13 }}>
                                Transcricao disponivel no bloco acima.
                              </p>
                            ) : (
                              <p style={{ color: "var(--text-3)", fontSize: 13 }}>
                                Sem descricao disponivel para este video.
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                    </FragmentRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

interface FragmentRowProps {
  summaryRow: ReactNode;
  children: ReactNode;
  isExpanded: boolean;
  onToggle: () => void;
}

function FragmentRow({ summaryRow, children, isExpanded, onToggle }: FragmentRowProps) {
  return (
    <>
      <tr
        onClick={onToggle}
        className="group/row"
        style={{ background: isExpanded ? "var(--surface-hover)" : undefined }}
      >
        {summaryRow}
      </tr>
      {isExpanded ? <tr>{children}</tr> : null}
    </>
  );
}
