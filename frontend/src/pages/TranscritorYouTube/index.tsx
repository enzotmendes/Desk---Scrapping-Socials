import { Youtube } from "lucide-react";
import TranscritorBatch from "@/components/TranscritorBatch";

export default function TranscritorYouTube() {
  return (
    <TranscritorBatch
      platform="youtube"
      validateUrl={(url) => url.includes("youtube.com") || url.includes("youtu.be")}
      headerIcon={<Youtube className="w-[18px] h-[18px]" style={{ color: "#ef4444" }} />}
      headerTitle="Transcritor YouTube"
      headerSub="Transcreva multiplos videos do YouTube e gere roteiros para teleprompter"
      accentColor="#ef4444"
      contentMaxWidthClassName="max-w-[760px]"
      centerContent
    />
  );
}
