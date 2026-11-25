export interface AnnualRecordAuthor {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
}

export interface AnnualRecordContribution {
  id: string;
  capsule_id: string;
  content_type: string;
  created_at: string;
  added_at: string;
  author: AnnualRecordAuthor | null;
  body_text: string | null;
}

export interface AnnualRecord {
  id: string;
  year: number;
  title: string;
  editorial_summary: string;
  capsule_id: string;
  demo_scope: 'none' | 'showcase' | 'sandbox';
  is_demo_data: boolean;
  items: AnnualRecordContribution[];
}
