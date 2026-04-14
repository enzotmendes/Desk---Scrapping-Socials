import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import { fetchBackend, getPublicBackendBaseUrl } from "@/lib/backendApi";
import { Loader2, Play, Plus, Search, Trash2, Youtube } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import NewChannelDialog from "./NewChannelDialog";
import type { YouTubeChannel } from "./types";
import {
  formatCompactNumber,
  formatDate,
  getChannelSubtitle,
  getYouTubeSourceLabel,
  isYouTubeSchemaMissingError,
} from "./types";

interface Props {
  selectedChannelId: string | null;
  onSelectChannel: (channel: YouTubeChannel | null) => void;
}

export default function ChannelList({ selectedChannelId, onSelectChannel }: Props) {
  const { user, role } = useAuth();
  const [channels, setChannels] = useState<YouTubeChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [scrapingId, setScrapingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<YouTubeChannel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [schemaMessage, setSchemaMessage] = useState<string | null>(null);

  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
  }, []);

  const fetchChannels = useCallback(async () => {
    setLoading(true);
    try {
      setSchemaMissing(false);
      setSchemaMessage(null);
      let query = supabase.from("youtube_channels").select("*").order("created_at", { ascending: false });

      if (role !== "admin" && user?.id) {
        query = query.eq("user_id", user.id);
      }

      const { data, error } = await query;
      if (error) throw error;

      setChannels((data || []) as YouTubeChannel[]);
    } catch (error) {
      if (isYouTubeSchemaMissingError(error)) {
        setSchemaMissing(true);
        setSchemaMessage("A migration do YouTube ainda nao foi aplicada no Supabase deste ambiente.");
        setChannels([]);
      } else {
        const message = error instanceof Error ? error.message : "Erro ao buscar fontes do YouTube";
        toast.error(message);
      }
    } finally {
      setLoading(false);
    }
  }, [role, user?.id]);

  useEffect(() => {
    fetchChannels();
  }, [fetchChannels]);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const startPolling = (channelId: string, initialCount: number, startedAt: string) => {
    stopPolling();
    let attempts = 0;
    const maxAttempts = 30;

    pollingRef.current = setInterval(async () => {
      attempts += 1;

      try {
        const [{ count, error }, { data: channelData, error: channelError }] = await Promise.all([
          supabase
            .from("youtube_videos")
            .select("*", { count: "exact", head: true })
            .eq("channel_id", channelId),
          supabase
            .from("youtube_channels")
            .select("last_scraped_at")
            .eq("id", channelId)
            .maybeSingle(),
        ]);

        if (error) throw error;
        if (channelError) throw channelError;

        const hasFreshScrape =
          typeof channelData?.last_scraped_at === "string" &&
          new Date(channelData.last_scraped_at).getTime() >= new Date(startedAt).getTime();

        if (hasFreshScrape || (count != null && count > initialCount)) {
          const newVideos = Math.max((count ?? initialCount) - initialCount, 0);
          toast.dismiss(`youtube-scrape-${channelId}`);
          toast.success(
            newVideos > 0
              ? `Scraping concluido! ${newVideos} novo(s) video(s) encontrado(s).`
              : "Scraping concluido! Os dados do YouTube foram atualizados.",
          );
          stopPolling();
          fetchChannels();
        }
      } catch {
        // silent retry
      }

      if (attempts >= maxAttempts) {
        toast.dismiss(`youtube-scrape-${channelId}`);
        toast.info("O scraping ainda esta em andamento. Recarregue a pagina para verificar novos videos.");
        stopPolling();
        fetchChannels();
      }
    }, 8000);
  };

  const handleScrape = async (event: MouseEvent<HTMLButtonElement>, channel: YouTubeChannel) => {
    event.stopPropagation();
    setScrapingId(channel.id);

    try {
      const { count: currentCount, error: countError } = await supabase
        .from("youtube_videos")
        .select("*", { count: "exact", head: true })
        .eq("channel_id", channel.id);

      if (countError) throw countError;
      const startedAt = new Date().toISOString();

      let started = false;

      try {
        const response = await fetchBackend("/youtube/collect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            youtubeUrl: channel.url,
            maxResults: channel.source_type === "video" ? 1 : channel.max_videos ?? 12,
            channel_row_id: channel.id,
            channel_name: channel.name,
            channel_url: channel.url,
            source_type: channel.source_type,
            source_name: channel.name,
          }),
        });

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.detail || data.error || `HTTP ${response.status}`);
        }

        started = true;
      } catch (backendError) {
        const { error } = await supabase.functions.invoke("apify-proxy", {
          body: {
            scraperType: "youtube",
            youtubeUrl: channel.url,
            maxResults: channel.source_type === "video" ? 1 : channel.max_videos ?? 12,
            backendUrl: getPublicBackendBaseUrl(),
            webhookPayload: {
              channel_row_id: channel.id,
              channel_name: channel.name,
              channel_url: channel.url,
              source_type: channel.source_type,
              source_name: channel.name,
            },
          },
        });

        if (error) {
          const backendMessage = backendError instanceof Error ? backendError.message : null;
          throw new Error(
            backendMessage
              ? `${backendMessage}. Fallback Supabase: ${error.message}`
              : error.message,
          );
        }

        started = true;
      }

      if (!started) throw new Error("Nao foi possivel iniciar o scraping do YouTube");

      toast.success(
        channel.source_type === "video"
          ? "Scraping do video iniciado com sucesso!"
          : "Scraping do canal iniciado com sucesso!",
      );
      toast.loading("Aguardando o actor processar o canal. Isso pode levar alguns minutos.", {
        id: `youtube-scrape-${channel.id}`,
        duration: Infinity,
      });

      startPolling(channel.id, currentCount ?? 0, startedAt);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro ao iniciar scraping";
      toast.error(message);
    } finally {
      setScrapingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;

    setDeleting(true);
    try {
      const { error } = await supabase.from("youtube_channels").delete().eq("id", deleteTarget.id);
      if (error) throw error;

      toast.success("Canal excluido com sucesso!");
      if (selectedChannelId === deleteTarget.id) {
        onSelectChannel(null);
      }
      setDeleteTarget(null);
      fetchChannels();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro ao excluir canal";
      toast.error(message);
    } finally {
      setDeleting(false);
    }
  };

  const filteredChannels = channels.filter((channel) => {
    const query = search.toLowerCase();
    return (
      channel.name.toLowerCase().includes(query) ||
      (channel.handle || "").toLowerCase().includes(query) ||
      (channel.channel_id || "").toLowerCase().includes(query) ||
      channel.url.toLowerCase().includes(query)
    );
  });

  return (
    <div>
      {schemaMissing ? (
        <div
          style={{
            background: "rgba(239,68,68,0.08)",
            border: "1px solid rgba(239,68,68,0.18)",
            color: "var(--text-2)",
            borderRadius: 18,
            padding: 18,
            marginBottom: 24,
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text-1)", marginBottom: 6 }}>
            Modulo YouTube ainda nao foi criado no banco
          </div>
          <p style={{ fontSize: 13, lineHeight: 1.6, margin: 0 }}>
            {schemaMessage} Rode a migration <code>20260406_youtube_scraper.sql</code> e, se necessario,
            a <code>20260406_youtube_source_type.sql</code> no Supabase para habilitar a pagina.
          </p>
        </div>
      ) : null}

      <div className="insp-toolbar">
        <div className="search-wrap">
          <Search className="search-icon" size={15} />
          <input
            className="search-input"
            placeholder="Buscar fonte..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <button className="btn-primary" onClick={() => setDialogOpen(true)} disabled={schemaMissing}>
          <Plus size={15} /> Nova fonte
        </button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--text-3)" }} />
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{ background: "var(--surface)" }}
          >
            <Youtube className="w-4 h-4" style={{ color: "var(--text-3)" }} />
          </div>
          <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
            Nenhuma fonte encontrada.
          </p>
        </div>
      ) : (
        <div className="profiles-grid">
          {filteredChannels.map((channel) => {
            const isSelected = selectedChannelId === channel.id;

            return (
              <div
                key={channel.id}
                onClick={() => onSelectChannel(isSelected ? null : channel)}
                className={`profile-card${isSelected ? " selected" : ""}`}
              >
                <div className="profile-card-inner">
                  <div className="profile-top">
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      <div className="profile-avatar">
                        {channel.thumbnail ? (
                          <img
                            src={channel.thumbnail}
                            alt={channel.name}
                            style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: "inherit" }}
                          />
                        ) : (
                          channel.name.charAt(0).toUpperCase()
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="profile-name">{channel.name}</div>
                        <div className="profile-handle">{getChannelSubtitle(channel)}</div>
                      </div>
                    </div>

                    <div className="profile-actions">
                      <button
                        onClick={(event) => {
                          event.stopPropagation();
                          setDeleteTarget(channel);
                        }}
                        className="icon-btn"
                        title="Excluir"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="profile-stats">
                    <div>
                      <div className="stat-value">{channel.source_type === "video" ? 1 : channel.max_videos ?? 12}</div>
                      <div className="stat-label">
                        {channel.source_type === "video" ? "Video alvo" : "Videos/coleta"}
                      </div>
                    </div>
                    <div>
                      <div className="stat-value">
                        {formatCompactNumber(channel.source_type === "video" ? channel.video_count : channel.subscriber_count)}
                      </div>
                      <div className="stat-label">
                        {channel.source_type === "video" ? "Videos no canal" : "Inscritos"}
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <span className="profile-tag">
                      {getYouTubeSourceLabel(channel)}
                    </span>
                    <button
                      className="btn-ghost"
                      onClick={(event) => handleScrape(event, channel)}
                      disabled={scrapingId === channel.id}
                    >
                      {scrapingId === channel.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Play size={13} />
                      )}
                      Scraping
                    </button>
                  </div>

                  <div style={{ marginTop: 10, fontSize: 11, color: "var(--text-3)" }}>
                    {channel.last_scraped_at ? `Ultima coleta: ${formatDate(channel.last_scraped_at)}` : "Nunca coletado"}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <NewChannelDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreated={fetchChannels} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent
          style={{
            background: "var(--dialog-bg)",
            border: "1px solid var(--border)",
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle style={{ color: "var(--text-1)" }}>Excluir canal</AlertDialogTitle>
            <AlertDialogDescription style={{ color: "var(--text-2)" }}>
              Tem certeza que deseja excluir a fonte{" "}
              <strong style={{ color: "var(--text-1)" }}>{deleteTarget?.name}</strong>?
              Todos os videos relacionados serao removidos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              style={{
                border: "1px solid var(--border)",
                color: "var(--text-2)",
                background: "transparent",
              }}
            >
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              style={{ background: "#ef4444", color: "#fff" }}
            >
              {deleting ? "Excluindo..." : "Excluir"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
