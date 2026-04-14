import { useEffect, useEffectEvent, useRef, useState, startTransition, type ReactNode } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Languages,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { toast } from "sonner";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { fetchBackend } from "@/lib/backendApi";

type Platform = "instagram" | "youtube";
type BatchStatus = "processing" | "completed" | "partial_error" | null;
type ItemStatus = "pending" | "processing" | "success" | "error";

interface QueueItem {
  id: string;
  url: string;
  platform: Platform;
  status: ItemStatus;
  detected_language: string | null;
  transcricao_original: string | null;
  roteiro_adaptado: string | null;
  error_message: string | null;
}

interface BatchStatusResponse {
  batch_id: string;
  status: Exclude<BatchStatus, null>;
  total: number;
  completed: number;
  items: QueueItem[];
}

export interface TranscritorBatchProps {
  platform: Platform;
  validateUrl: (url: string) => boolean;
  headerIcon: ReactNode;
  headerTitle: string;
  headerSub: string;
  accentColor: string;
  contentMaxWidthClassName?: string;
  centerContent?: boolean;
}

const STATUS_META: Record<
  ItemStatus,
  {
    label: string;
    background: string;
    border: string;
    color: string;
  }
> = {
  pending: {
    label: "pendente",
    background: "rgba(148,163,184,0.12)",
    border: "1px solid rgba(148,163,184,0.18)",
    color: "#cbd5e1",
  },
  processing: {
    label: "transcrevendo",
    background: "rgba(59,130,246,0.12)",
    border: "1px solid rgba(59,130,246,0.2)",
    color: "#93c5fd",
  },
  success: {
    label: "concluido",
    background: "rgba(34,197,94,0.12)",
    border: "1px solid rgba(34,197,94,0.2)",
    color: "#86efac",
  },
  error: {
    label: "erro",
    background: "rgba(239,68,68,0.12)",
    border: "1px solid rgba(239,68,68,0.2)",
    color: "#fca5a5",
  },
};

function normalizeEnteredUrl(rawUrl: string) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(www\.|instagram\.com|youtube\.com|m\.youtube\.com|youtu\.be)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function parseUrlLines(input: string) {
  return input
    .split("\n")
    .map((line) => normalizeEnteredUrl(line))
    .filter((line) => line.length > 0);
}

function countCompletedItems(items: QueueItem[]) {
  return items.filter((item) => item.status === "success" || item.status === "error").length;
}

function formatLanguageLabel(language: string | null | undefined) {
  if (!language) return "Nao identificado";

  const normalized = language.trim().toLowerCase();
  const labels: Record<string, string> = {
    pt: "Portugues",
    "pt-br": "Portugues do Brasil",
    en: "English",
    es: "Espanol",
    fr: "Francais",
    de: "Deutsch",
    it: "Italiano",
  };

  return labels[normalized] ? `${labels[normalized]} (${normalized})` : normalized.toUpperCase();
}

function buildResultText(item: QueueItem) {
  const languageCode = (item.detected_language || "unknown").toUpperCase();
  return [
    "========================================",
    `URL: ${item.url}`,
    `Idioma detectado: ${formatLanguageLabel(item.detected_language)}`,
    "========================================",
    "",
    `TRANSCRICAO ORIGINAL (${languageCode})`,
    item.transcricao_original || "",
    "",
    "ROTEIRO ADAPTADO (PT-BR / Teleprompter)",
    item.roteiro_adaptado || "",
    "",
    "----------------------------------------",
  ].join("\n");
}

function buildConsolidatedText(items: QueueItem[]) {
  return items
    .filter((item) => item.status === "success")
    .map((item) => buildResultText(item))
    .join("\n\n");
}

async function copyToClipboard(text: string, successMessage: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(successMessage);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Nao foi possivel copiar";
    toast.error(message);
  }
}

function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export default function TranscritorBatch({
  platform,
  validateUrl,
  headerIcon,
  headerTitle,
  headerSub,
  accentColor,
  contentMaxWidthClassName = "max-w-[1120px]",
  centerContent = false,
}: TranscritorBatchProps) {
  const { user } = useAuth();
  const [urlText, setUrlText] = useState("");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<BatchStatus>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [isStarting, setIsStarting] = useState(false);
  const completionToastRef = useRef<string | null>(null);

  const syncBatchState = useEffectEvent((payload: BatchStatusResponse) => {
    startTransition(() => {
      setItems(payload.items);
      setBatchStatus(payload.status);
      setCompletedCount(payload.completed);
    });

    if (payload.status !== "processing" && completionToastRef.current !== payload.status) {
      completionToastRef.current = payload.status;
      if (payload.status === "partial_error") {
        toast.warning("Lote finalizado com erros parciais. Os itens concluidos ja estao no documento.");
      } else {
        toast.success("Lote finalizado com sucesso.");
      }
    }
  });

  const fetchBatchStatus = useEffectEvent(async (currentBatchId: string) => {
    try {
      const query = user?.id ? `?user_id=${encodeURIComponent(user.id)}` : "";
      const response = await fetchBackend(`/transcribe/batch/${currentBatchId}${query}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.detail || data.error || `HTTP ${response.status}`);
      }

      const data = (await response.json()) as BatchStatusResponse;
      syncBatchState(data);
    } catch {
      // keep polling on transient errors
    }
  });

  useEffect(() => {
    if (!batchId) return;

    fetchBatchStatus(batchId);
    if (batchStatus && batchStatus !== "processing") return;

    const intervalId = window.setInterval(() => {
      fetchBatchStatus(batchId);
    }, 5000);

    return () => window.clearInterval(intervalId);
  }, [batchId, batchStatus]);

  const isRunning = batchStatus === "processing";
  const isQueueLocked = batchId !== null;
  const successItems = items.filter((item) => item.status === "success");
  const errorItems = items.filter((item) => item.status === "error");
  const processingCount = items.filter((item) => item.status === "processing").length;
  const pendingCount = items.filter((item) => item.status === "pending").length;
  const totalCount = items.length;
  const derivedCompleted = completedCount || countCompletedItems(items);
  const progressPercent = totalCount > 0 ? Math.round((derivedCompleted / totalCount) * 100) : 0;
  const consolidatedText = buildConsolidatedText(items);

  const handleReset = () => {
    setUrlText("");
    setItems([]);
    setBatchId(null);
    setBatchStatus(null);
    setCompletedCount(0);
    completionToastRef.current = null;
  };

  const handleAddLinks = () => {
    if (isQueueLocked) {
      toast.info("Clique em 'Novo lote' para montar outra fila.");
      return;
    }

    const parsedLinks = parseUrlLines(urlText);
    if (parsedLinks.length === 0) {
      toast.error("Insira pelo menos uma URL");
      return;
    }

    const invalidLinks = parsedLinks.filter((url) => !validateUrl(url));
    if (invalidLinks.length > 0) {
      toast.error(`${invalidLinks.length} URL(s) invalidas para ${platform === "instagram" ? "Instagram" : "YouTube"}`);
      return;
    }

    const existingUrls = new Set(items.map((item) => item.url));
    const newItems = parsedLinks
      .filter((url) => !existingUrls.has(url))
      .map<QueueItem>((url) => ({
        id: crypto.randomUUID(),
        url,
        platform,
        status: "pending",
        detected_language: null,
        transcricao_original: null,
        roteiro_adaptado: null,
        error_message: null,
      }));

    if (newItems.length === 0) {
      toast.info("Todas as URLs ja foram adicionadas");
      return;
    }

    startTransition(() => {
      setItems((currentItems) => [...currentItems, ...newItems]);
      setUrlText("");
    });
    toast.success(`${newItems.length} link(s) adicionado(s) a fila`);
  };

  const handleRemoveItem = (itemId: string) => {
    setItems((currentItems) => currentItems.filter((item) => item.id !== itemId));
  };

  const handleStartBatch = async () => {
    if (!user?.id) {
      toast.error("Nao foi possivel identificar o usuario atual");
      return;
    }

    const pendingItems = items.filter((item) => item.status === "pending");
    if (pendingItems.length === 0) {
      toast.error("Adicione pelo menos uma URL antes de iniciar");
      return;
    }

    setIsStarting(true);
    completionToastRef.current = null;

    try {
      const response = await fetchBackend("/transcribe/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          urls: pendingItems.map((item) => item.url),
          platform,
          user_id: user.id,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const detail = typeof data.detail === "string" ? data.detail : data.detail?.message;
        throw new Error(detail || data.error || `HTTP ${response.status}`);
      }

      const data = (await response.json()) as { batch_id: string; status: Exclude<BatchStatus, null>; total: number };
      setBatchId(data.batch_id);
      setBatchStatus(data.status);
      setCompletedCount(0);
      toast.success(`Lote iniciado com ${data.total} URL(s). O processamento segue todos os links ao mesmo tempo.`);
      await fetchBatchStatus(data.batch_id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro ao iniciar a transcricao em lote";
      toast.error(message);
    } finally {
      setIsStarting(false);
    }
  };

  return (
    <div className="flex flex-col flex-1">
      <div className="page-header">
        <div className="page-header-icon">{headerIcon}</div>
        <div>
          <h1 className="page-header-title" style={{ fontFamily: "'Montserrat', sans-serif", fontWeight: 700 }}>
            {headerTitle}
          </h1>
          <p className="page-header-sub">{headerSub}</p>
        </div>
      </div>

      <div
        className="page-content overflow-y-auto flex-1"
        style={centerContent ? { display: "flex", justifyContent: "center" } : undefined}
      >
        <div className={`w-full ${contentMaxWidthClassName} mx-auto space-y-6`}>
          <section className="form-card">
            <div className="batch-section-header">
              <div className="batch-section-copy">
                <div className="form-card-title">
                  <Link2 className="w-3.5 h-3.5" />
                  1. Input de links
                </div>
                <p style={{ color: "var(--text-3)", fontSize: 13, lineHeight: 1.6, marginTop: -2, marginBottom: 0 }}>
                  Cole uma URL por linha. A fila aceita 30-60+ links por lote sem interromper os itens que falharem.
                </p>
              </div>
            </div>

            <Textarea
              value={urlText}
              onChange={(event) => setUrlText(event.target.value)}
              placeholder={
                platform === "instagram"
                  ? "https://www.instagram.com/reel/...\nhttps://www.instagram.com/p/..."
                  : "https://www.youtube.com/watch?v=...\nhttps://youtu.be/..."
              }
              rows={8}
              className="text-[13px] resize-none mt-4"
              disabled={isQueueLocked || isStarting}
            />

            <div className="batch-actions-row">
              <div className="batch-actions-main">
                <button
                  type="button"
                  className="btn-primary batch-button"
                  onClick={handleAddLinks}
                  disabled={!urlText.trim() || isQueueLocked || isStarting}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Adicionar links
                </button>

                <div
                  className="batch-inline-note"
                  style={{ color: "var(--text-3)" }}
                >
                  <Languages className="w-3.5 h-3.5" style={{ color: accentColor }} />
                  Validacao especifica para {platform === "instagram" ? "Instagram" : "YouTube"}
                </div>
              </div>

              <div className="batch-actions-side">
                <button
                  type="button"
                  className="btn-ghost batch-button batch-button-ghost"
                  onClick={handleReset}
                  disabled={isRunning || isStarting || (items.length === 0 && !urlText.trim())}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Novo lote
                </button>
              </div>
            </div>
          </section>

          <section className="form-card !p-0">
            <div
              className="px-5 py-4 flex flex-wrap items-center justify-between gap-3"
              style={{ borderBottom: "1px solid var(--border)" }}
            >
              <div>
                <div className="form-card-title !mb-1">
                  <Languages className="w-3.5 h-3.5" />
                  2. Fila e progresso
                </div>
                <p style={{ color: "var(--text-3)", fontSize: 12, margin: 0 }}>
                  {totalCount > 0
                    ? `${derivedCompleted}/${totalCount} transcritos`
                    : "Adicione links para montar a fila"}
                </p>
              </div>

              <button
                type="button"
                className="btn-cta batch-button batch-progress-button disabled:opacity-40"
                style={{
                  background: `linear-gradient(135deg, ${accentColor}, rgba(255,255,255,0.08))`,
                  boxShadow: `0 10px 28px ${accentColor}33`,
                }}
                onClick={handleStartBatch}
                disabled={totalCount === 0 || isQueueLocked || isStarting}
              >
                <span className="flex items-center justify-center gap-2">
                  {isStarting || isRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  {isRunning ? "Transcrevendo..." : isStarting ? "Iniciando..." : "Iniciar Transcricao em Lote"}
                </span>
              </button>
            </div>

            <div className="px-5 pt-4 pb-2">
              <div
                style={{
                  width: "100%",
                  height: 10,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.06)",
                  overflow: "hidden",
                  border: "1px solid rgba(255,255,255,0.05)",
                }}
              >
                <div
                  style={{
                    width: `${progressPercent}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: `linear-gradient(135deg, ${accentColor}, rgba(255,255,255,0.32))`,
                    transition: "width 0.28s ease",
                  }}
                />
              </div>

              <div className="flex flex-wrap gap-2 mt-3 pb-3">
                <span className="badge" style={{ background: STATUS_META.pending.background, border: STATUS_META.pending.border, color: STATUS_META.pending.color }}>
                  {pendingCount} pendentes
                </span>
                <span className="badge" style={{ background: STATUS_META.processing.background, border: STATUS_META.processing.border, color: STATUS_META.processing.color }}>
                  {processingCount} transcrevendo
                </span>
                <span className="badge" style={{ background: STATUS_META.success.background, border: STATUS_META.success.border, color: STATUS_META.success.color }}>
                  {successItems.length} concluidos
                </span>
                <span className="badge" style={{ background: STATUS_META.error.background, border: STATUS_META.error.border, color: STATUS_META.error.color }}>
                  {errorItems.length} erros
                </span>
              </div>
            </div>

            {totalCount === 0 ? (
              <div className="px-5 py-10 flex flex-col items-center justify-center gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center"
                  style={{ background: "var(--surface)" }}
                >
                  <Link2 className="w-4 h-4" style={{ color: "var(--text-3)" }} />
                </div>
                <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
                  Nenhum link na fila ainda.
                </p>
              </div>
            ) : (
              <AnimatePresence initial={false}>
                {items.map((item) => {
                  const statusMeta = STATUS_META[item.status];
                  return (
                    <motion.div
                      key={item.id}
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="px-5 py-4"
                      style={{ borderTop: "1px solid var(--border)" }}
                    >
                      <div className="flex items-start gap-3">
                        <span
                          className="badge"
                          style={{
                            background: statusMeta.background,
                            border: statusMeta.border,
                            color: statusMeta.color,
                            marginTop: 1,
                          }}
                        >
                          {item.status === "processing" ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                          {item.status === "success" ? <CheckCircle2 className="w-3 h-3" /> : null}
                          {item.status === "error" ? <AlertCircle className="w-3 h-3" /> : null}
                          {statusMeta.label}
                        </span>

                        <div className="min-w-0 flex-1">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-[13px] transition-opacity hover:opacity-80"
                            style={{ color: "var(--text-1)" }}
                            title={item.url}
                          >
                            <span className="truncate max-w-[780px]">{item.url}</span>
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" style={{ color: accentColor }} />
                          </a>

                          {item.detected_language ? (
                            <div style={{ color: "var(--text-3)", fontSize: 12, marginTop: 6 }}>
                              Idioma detectado: {formatLanguageLabel(item.detected_language)}
                            </div>
                          ) : null}

                          {item.error_message ? (
                            <div style={{ color: "#fda4af", fontSize: 12, lineHeight: 1.5, marginTop: 6 }}>
                              {item.error_message}
                            </div>
                          ) : null}
                        </div>

                        {!batchId && item.status === "pending" ? (
                          <button
                            type="button"
                            className="icon-btn shrink-0"
                            style={{ width: 28, height: 28 }}
                            onClick={() => handleRemoveItem(item.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            )}
          </section>

          <section className="form-card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="form-card-title">
                  <Copy className="w-3.5 h-3.5" />
                  3. Resultado consolidado
                </div>
                <p style={{ color: "var(--text-3)", fontSize: 13, lineHeight: 1.6, marginTop: -2, marginBottom: 0 }}>
                  O documento abaixo junta a transcricao original no idioma de origem com o roteiro adaptado em PT-BR para teleprompter.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-ghost batch-button batch-button-ghost"
                  disabled={successItems.length === 0}
                  onClick={() => copyToClipboard(consolidatedText, "Documento consolidado copiado.")}
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copiar tudo
                </button>
                <button
                  type="button"
                  className="btn-ghost batch-button batch-button-ghost"
                  disabled={successItems.length === 0}
                  onClick={() =>
                    downloadTextFile(
                      `transcritor-${platform}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`,
                      consolidatedText,
                    )
                  }
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar .txt
                </button>
              </div>
            </div>

            {successItems.length === 0 && errorItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-14 gap-3">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center"
                  style={{ background: "var(--surface)" }}
                >
                  <Languages className="w-4 h-4" style={{ color: "var(--text-3)" }} />
                </div>
                <p className="text-[13px]" style={{ color: "var(--text-3)" }}>
                  Os blocos consolidados vao aparecer aqui conforme cada URL for concluida.
                </p>
              </div>
            ) : (
              <div className="space-y-4 mt-5">
                {successItems.map((item) => (
                  <div
                    key={item.id}
                    className="section-card"
                    style={{
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div className="section-card-bar" style={{ background: accentColor }} />
                    <div className="section-card-body">
                      <div className="section-card-header">
                        <div className="section-card-label" style={{ color: accentColor }}>
                          <Languages className="w-3.5 h-3.5" />
                          Resultado pronto
                        </div>

                        <button
                          type="button"
                          className="btn-ghost batch-button batch-button-compact"
                          onClick={() => copyToClipboard(buildResultText(item), "Bloco copiado.")}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copiar
                        </button>
                      </div>

                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 text-[13px] font-medium transition-opacity hover:opacity-80"
                        style={{ color: "var(--text-1)" }}
                      >
                        <Link2 className="w-3.5 h-3.5" style={{ color: accentColor }} />
                        {item.url}
                        <ExternalLink className="w-3.5 h-3.5" style={{ color: accentColor }} />
                      </a>

                      <div style={{ color: "var(--text-3)", fontSize: 12, marginTop: 8 }}>
                        Idioma detectado: {formatLanguageLabel(item.detected_language)}
                      </div>

                      <div className="grid gap-4 mt-4">
                        <div
                          className="rounded-xl p-4"
                          style={{
                            background: "rgba(255,255,255,0.03)",
                            border: "1px solid rgba(255,255,255,0.06)",
                          }}
                        >
                          <div style={{ color: "var(--text-1)", fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 10 }}>
                            Transcricao original
                          </div>
                          <div style={{ color: "var(--text-2)", fontSize: 13, lineHeight: 1.7, whiteSpace: "pre-wrap" }}>
                            {item.transcricao_original}
                          </div>
                        </div>

                        <div
                          className="rounded-xl p-4"
                          style={{
                            background: `${accentColor}0d`,
                            border: `1px solid ${accentColor}33`,
                          }}
                        >
                          <div style={{ color: accentColor, fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", marginBottom: 10 }}>
                            Roteiro adaptado
                          </div>
                          <div style={{ color: "var(--text-1)", fontSize: 13, lineHeight: 1.75, whiteSpace: "pre-wrap" }}>
                            {item.roteiro_adaptado}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}

                {errorItems.length > 0 ? (
                  <div
                    className="rounded-2xl p-4"
                    style={{
                      background: "rgba(239,68,68,0.06)",
                      border: "1px solid rgba(239,68,68,0.16)",
                    }}
                  >
                    <div className="form-card-title !mb-3">
                      <AlertCircle className="w-3.5 h-3.5" />
                      URLs com erro
                    </div>

                    <div className="space-y-3">
                      {errorItems.map((item) => (
                        <div key={item.id}>
                          <div style={{ color: "var(--text-1)", fontSize: 13, lineHeight: 1.5 }}>{item.url}</div>
                          <div style={{ color: "#fca5a5", fontSize: 12, lineHeight: 1.6, marginTop: 4 }}>
                            {item.error_message || "Falha ao processar este link."}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
