import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { normalizeYouTubeChannelUrl, normalizeYouTubeVideoUrl } from "./types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}

export default function NewChannelDialog({ open, onOpenChange, onCreated }: Props) {
  const { user } = useAuth();
  const [sourceType, setSourceType] = useState<"channel" | "video">("channel");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [maxVideos, setMaxVideos] = useState(12);
  const [loading, setLoading] = useState(false);

  const resetForm = () => {
    setSourceType("channel");
    setName("");
    setUrl("");
    setMaxVideos(12);
  };

  const handleSubmit = async () => {
    const trimmedName = name.trim();
    const normalizedUrl =
      sourceType === "video" ? normalizeYouTubeVideoUrl(url) : normalizeYouTubeChannelUrl(url);

    if (!trimmedName || !normalizedUrl) {
      toast.error("Preencha o nome e a URL da fonte");
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.from("youtube_channels").insert({
        user_id: user?.id ?? null,
        source_type: sourceType,
        name: trimmedName,
        url: normalizedUrl,
        max_videos: sourceType === "video" ? 1 : Math.min(50, Math.max(1, maxVideos)),
        updated_at: new Date().toISOString(),
      });

      if (error) throw error;

      toast.success("Canal criado com sucesso!");
      resetForm();
      onOpenChange(false);
      onCreated();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro ao criar canal";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    color: "var(--text-1)",
    borderRadius: "var(--radius)",
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg"
        style={{
          background: "var(--dialog-bg)",
          border: "1px solid var(--border)",
        }}
      >
        <DialogHeader>
          <DialogTitle style={{ color: "var(--text-1)" }}>Nova fonte do YouTube</DialogTitle>
        </DialogHeader>

        <div className="space-y-5 py-2">
          <div className="space-y-2">
            <Label className="text-xs font-medium" style={{ color: "var(--text-2)" }}>
              Tipo
            </Label>
            <div
              className="inline-flex gap-1 p-1.5 rounded-xl"
              style={{ background: "var(--surface)" }}
            >
              {([
                { value: "channel", label: "Canal" },
                { value: "video", label: "Video especifico" },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setSourceType(option.value)}
                  className="px-4 py-2 rounded-lg text-[13px] font-medium transition-all"
                  style={{
                    background: sourceType === option.value ? "var(--grad)" : "transparent",
                    color: sourceType === option.value ? "#fff" : "var(--text-3)",
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium" style={{ color: "var(--text-2)" }}>
              Nome
            </Label>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={sourceType === "video" ? "Ex: Video da concorrencia" : "Ex: Cortes da Marca"}
              className="h-9 text-[13px]"
              style={inputStyle}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium" style={{ color: "var(--text-2)" }}>
              {sourceType === "video" ? "URL do video" : "URL do canal"}
            </Label>
            <Input
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder={
                sourceType === "video"
                  ? "https://www.youtube.com/watch?v=... ou https://youtu.be/..."
                  : "https://www.youtube.com/@canal ou @canal"
              }
              className="h-9 text-[13px]"
              style={inputStyle}
            />
          </div>

          <div className="space-y-2">
            <Label className="text-xs font-medium" style={{ color: "var(--text-2)" }}>
              {sourceType === "video" ? "Quantidade" : "Videos por coleta"}
            </Label>
            <Input
              type="number"
              min={1}
              max={50}
              value={sourceType === "video" ? 1 : maxVideos}
              onChange={(event) => setMaxVideos(Math.min(50, Math.max(1, Number(event.target.value) || 1)))}
              disabled={sourceType === "video"}
              className="w-24 h-9 text-[13px]"
              style={inputStyle}
            />
            <p className="text-[12px]" style={{ color: "var(--text-3)" }}>
              {sourceType === "video"
                ? "Video especifico sempre busca apenas 1 item"
                : "Quantidade de videos buscados por execucao (1-50)"}
            </p>
          </div>
        </div>

        <DialogFooter style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="text-[13px]"
            style={{
              border: "1px solid var(--border)",
              color: "var(--text-2)",
              background: "transparent",
            }}
          >
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={loading}
            className="text-[13px]"
            style={{
              background: "var(--accent)",
              color: "#fff",
            }}
          >
            {loading ? "Salvando..." : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
