export type Tables<T extends string> = T extends "readapted_posts"
  ? {
      id: string;
      inspiration_post_id: string | null;
      profile_id: string | null;
      client_name: string | null;
      original_caption: string | null;
      original_post_url: string | null;
      original_thumbnail_url: string | null;
      media_type: string | null;
      tema: string | null;
      gancho: string | null;
      sugestao_readaptacao: string | null;
      score_relevancia: number | null;
      status: string | null;
      curtidas: number;
      envios: number;
      visualizacoes: number;
      transcricao: string | null;
      observacoes: string | null;
      created_at: string;
    }
  : T extends "youtube_channels"
    ? {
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
  : T extends "youtube_videos"
    ? {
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
      }
  : T extends "inspiration_posts"
    ? {
        id: string;
        profile_id: string;
        post_url: string | null;
        thumbnail_url: string | null;
        caption: string | null;
        media_type: string | null;
        analysis: Record<string, unknown> | null;
        readapted: boolean;
        curtidas: number | null;
        visualizacoes: number | null;
        created_at: string;
      }
    : T extends "inspiration_profiles"
      ? {
          id: string;
          client_name: string;
          own_instagram: string;
          instagram_handle: string;
          max_posts_per_url: number;
          post_urls: string[] | null;
          custom_prompt: string | null;
          created_at: string;
        }
      : T extends "inspiration_targets"
        ? {
            id: string;
            profile_id: string;
            instagram_url: string;
            created_at: string;
          }
        : never;
