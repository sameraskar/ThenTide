import { createClient } from '@/lib/supabase/server';
import type { AnnualRecord } from './types';

/**
 * Fetches the Annual Record and eligible public contributions for a given 4-digit year (Req 22.2, 22.4).
 * Returns null if no record exists or if an error occurs.
 */
export async function getAnnualRecord(year: number): Promise<AnnualRecord | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_annual_record', { p_year: year });
  if (error || !data) {
    return null;
  }
  return data as AnnualRecord;
}

/**
 * Admin-only operation to associate an eligible contribution with an annual record (Req 22.7).
 */
export async function adminAddAnnualItem(
  year: number,
  contributionId: string,
): Promise<{ success: boolean; annual_record_id: string; contribution_id: string }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_add_annual_item', {
    p_year: year,
    p_contribution_id: contributionId,
  });
  if (error) {
    throw error;
  }
  return data as { success: boolean; annual_record_id: string; contribution_id: string };
}
