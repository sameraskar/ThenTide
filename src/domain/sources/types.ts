// src/domain/sources/types.ts
// Domain types for source cards, metadata extraction, and SSRF policies (Task 23.2, 23.8)

export type MetadataStatus = 'pending' | 'ok' | 'metadata_unavailable' | 'user_entered';
export type AiStatus = 'pending' | 'ready' | 'unavailable' | 'failed' | 'not_requested';

export interface SourceCardItem {
  id: string;
  author_id: string;
  event_id?: string | null;
  event_record_id?: string | null;
  event_post_id?: string | null;
  contribution_id?: string | null;
  url: string;
  url_host: string;
  title?: string | null;
  publisher?: string | null;
  published_at?: string | null;
  description?: string | null;
  thumbnail_url?: string | null;
  commentary: string;
  metadata_status: MetadataStatus;
  ai_status: AiStatus;
  saved_at: string;
  thumbnail_display_permitted?: boolean;
}

export interface SaveSourceCardInput {
  eventId: string;
  url: string;
  commentary?: string;
  recordId?: string;
}

export interface ManualMetadataInput {
  sourceCardId: string;
  title: string;
  publisher?: string;
  publishedOn?: string;
}
