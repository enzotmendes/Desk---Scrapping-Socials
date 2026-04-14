import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronLeft, Youtube } from "lucide-react";
import ChannelList from "./ChannelList";
import VideosTable from "./VideosTable";
import type { YouTubeChannel } from "./types";
import { getChannelSubtitle } from "./types";

export default function YouTubePage() {
  const [selectedChannel, setSelectedChannel] = useState<YouTubeChannel | null>(null);

  return (
    <div className="flex flex-col flex-1">
      <div className="page-header">
        <div className="page-header-icon">
          <Youtube className="w-[18px] h-[18px]" style={{ color: "#ef4444" }} />
        </div>
        <div>
          <h1 className="page-header-title" style={{ fontFamily: "'Montserrat', sans-serif", fontWeight: 700 }}>
            YouTube
          </h1>
          <p className="page-header-sub">Gerencie fontes do YouTube e scrapeie canais ou videos especificos</p>
        </div>
      </div>

      <div className="page-content overflow-y-auto flex-1">
        <div className="w-full px-6 space-y-8">
          {!selectedChannel ? (
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            >
              <ChannelList selectedChannelId={null} onSelectChannel={setSelectedChannel} />
            </motion.div>
          ) : (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={selectedChannel.id}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="flex items-center gap-4" style={{ marginBottom: 32 }}>
                  <button
                    onClick={() => setSelectedChannel(null)}
                    className="icon-btn"
                    style={{ width: 32, height: 32 }}
                  >
                    <ChevronLeft size={15} />
                  </button>

                  <div>
                    <h2 style={{ fontSize: 16, fontWeight: 600, color: "var(--text-1)" }}>
                      Resultados de {selectedChannel.name}
                    </h2>
                    <p style={{ fontSize: 12, color: "var(--text-3)", marginTop: 2 }}>
                      {getChannelSubtitle(selectedChannel)}
                    </p>
                  </div>
                </div>

                <VideosTable channelId={selectedChannel.id} />
              </motion.div>
            </AnimatePresence>
          )}
        </div>
      </div>
    </div>
  );
}
