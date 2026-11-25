// supabase/functions/_shared/ai/input.ts
// Eligibility gate and Retrieved_Source_Set builder (Req 12.3, 12.9, 27.18, 28.5, 28.6, 28.9, 28.11, 28.12)

import {
  AiProvider,
  AiRequest,
  PerspectiveInput,
  RetrievedSource,
  SnapshotSummary,
  TargetText,
} from './adapter.ts';

export type BuildInputResult =
  | {
      eligible: true;
      request: AiRequest;
      userId: string | null;
      sources: RetrievedSource[];
    }
  | {
      eligible: false;
      status: 'unavailable' | 'not_requested' | 'deferred';
      reason: string;
      label?: string;
    };

/**
 * Builds the Retrieved_Source_Set from:
 * 1. Attached Source_Cards (fetched under Req 11)
 * 2. Curated event_sources of the linked Event
 * Excerpts are limited to 500 characters. No external web search is ever performed.
 */
export async function buildRetrievedSourceSet(
  job: { target_type: string; target_id: string },
  supabase: any
): Promise<RetrievedSource[]> {
  const sources: RetrievedSource[] = [];

  try {
    // 1. Attached Source Cards
    let targetContribId: string | null = null;
    let targetEventId: string | null = null;

    if (job.target_type === 'contribution' || job.target_type === 'capsule_contribution') {
      targetContribId = job.target_id;
    } else if (job.target_type === 'event_record') {
      const { data: er } = await supabase
        .from('event_records')
        .select('event_id')
        .eq('id', job.target_id)
        .maybeSingle();
      if (er?.event_id) targetEventId = er.event_id;
    } else if (job.target_type === 'source_card') {
      const { data: sc } = await supabase
        .from('source_cards')
        .select('contribution_id, event_id')
        .eq('id', job.target_id)
        .maybeSingle();
      if (sc?.contribution_id) targetContribId = sc.contribution_id;
      if (sc?.event_id) targetEventId = sc.event_id;
    }

    if (targetContribId) {
      const { data: cards } = await supabase
        .from('source_cards')
        // Real columns of public.source_cards (0025): published_at, metadata_retrieved_at, saved_at (there is no published_on or created_at).
        .select('id, url, title, publisher, published_at, commentary, metadata_retrieved_at, saved_at')
        .eq('contribution_id', targetContribId)
        .neq('moderation_state', 'quarantined');

      if (Array.isArray(cards)) {
        for (const c of cards) {
          sources.push({
            sourceId: c.id,
            url: c.url,
            title: c.title || 'Source',
            publisher: c.publisher || undefined,
            publishedAt: c.published_at || undefined,
            retrievedAt: c.metadata_retrieved_at || c.saved_at,
            excerpt: c.commentary ? c.commentary.slice(0, 500) : undefined,
          });
        }
      }
    }

    if (targetEventId) {
      const { data: eventSrcs } = await supabase
        .from('event_sources')
        // Real columns of public.event_sources (0020): retrieved_at and curator_summary; the table has no moderation_state, created_at or summary.
        .select('id, url, title, publisher, published_at, retrieved_at, curator_summary')
        .eq('event_id', targetEventId);

      if (Array.isArray(eventSrcs)) {
        for (const es of eventSrcs) {
          sources.push({
            sourceId: es.id,
            url: es.url,
            title: es.title,
            publisher: es.publisher || undefined,
            publishedAt: es.published_at || undefined,
            retrievedAt: es.retrieved_at,
            excerpt: es.curator_summary ? es.curator_summary.slice(0, 500) : undefined,
          });
        }
      }
    }
  } catch (err) {
    console.error('Error building Retrieved_Source_Set:', err);
  }

  return sources;
}

/**
 * Evaluates the 6-step AI eligibility gate before any provider call or usage reservation.
 */
export async function buildProviderInput(
  job: {
    id: string;
    target_type: string;
    target_id: string;
    job_type: string;
    prompt_version: string;
    demo_scope: string;
  },
  provider: AiProvider | null,
  supabase: any
): Promise<BuildInputResult> {
  // Step 1: Provider configured check
  if (!provider) {
    return {
      eligible: false,
      status: 'unavailable',
      reason: 'provider_not_configured_or_disabled',
    };
  }

  // Step 2: Demo scope check (Req 20.30; no live calls for showcase, template, or sandbox)
  if (job.demo_scope !== 'none') {
    return {
      eligible: false,
      status: 'unavailable',
      reason: 'demo_scope_no_live_calls',
    };
  }

  // Step 3: Target class evaluation
  const isCapsuleTarget =
    job.target_type === 'contribution' ||
    job.target_type === 'capsule_contribution' ||
    job.target_type === 'presentation';

  if (isCapsuleTarget) {
    // 3a. Free-tier provider: NEVER send private capsule content regardless of consent!
    if (!provider.allowsPrivateContent) {
      return {
        eligible: false,
        status: 'not_requested',
        label: 'AI context not available for private content',
        reason: 'provider_refuses_private_content',
      };
    }

    // 3b. Future privacy-preserving provider: check consent and sealed barrier
    const contribId = job.target_id;
    const { data: contrib } = await supabase
      .from('capsule_contributions')
      .select('id, capsule_id, author_id, ai_processing_consent')
      .eq('id', contribId)
      .maybeSingle();

    if (!contrib) {
      return {
        eligible: false,
        status: 'unavailable',
        reason: 'contribution_not_found',
      };
    }

    if (contrib.ai_processing_consent !== true) {
      return {
        eligible: false,
        status: 'not_requested',
        label: 'AI context not requested',
        reason: 'no_consent',
      };
    }

    // Check capsule sealed barrier (Req 27.18)
    const { data: capsule } = await supabase
      .from('capsules')
      .select('status, opens_at')
      .eq('id', contrib.capsule_id)
      .maybeSingle();

    // Fail closed: the persisted status can lag the Effective_Status (no scheduler), so anything that is not a persisted OPENED capsule whose
    // opens_at has passed is treated as still sealed.
    if (!capsule || capsule.status !== 'OPENED' || new Date(capsule.opens_at).getTime() > Date.now()) {
      return {
        eligible: false,
        status: 'deferred',
        label: 'Context generated after opening',
        reason: 'sealed_barrier_deferred_until_open',
      };
    }
  }

  // Step 4 & 5: Load target text & sources
  let targetText: TargetText = { id: job.target_id, text: '' };
  let userId: string | null = null;

  if (job.target_type === 'event_record') {
    const { data: er } = await supabase
      .from('event_records')
      // public.event_records (0020) keeps its text in "body"; there is no summary, prediction_text or raw_text column.
      .select('id, author_id, body')
      .eq('id', job.target_id)
      .maybeSingle();

    if (!er) {
      return { eligible: false, status: 'unavailable', reason: 'event_record_not_found' };
    }
    userId = er.author_id;
    targetText = {
      id: er.id,
      text: er.body || '',
      authorId: er.author_id,
    };
  } else if (job.target_type === 'source_card') {
    const { data: sc } = await supabase
      .from('source_cards')
      .select('id, author_id, title, commentary, url')
      .eq('id', job.target_id)
      .maybeSingle();

    if (!sc) {
      return { eligible: false, status: 'unavailable', reason: 'source_card_not_found' };
    }
    userId = sc.author_id;
    targetText = {
      id: sc.id,
      text: `${sc.title || ''}\n${sc.commentary || ''}\n${sc.url}`,
      authorId: sc.author_id,
    };
  } else {
    const { data: cc } = await supabase
      .from('capsule_contributions')
      // public.capsule_contributions (0003) is metadata only: text is in contribution_payloads.body_text, the source link is
      // source_item_type / source_item_id (a source_cards row when the type is 'source_card').
      .select('id, author_id, source_item_type, source_item_id')
      .eq('id', job.target_id)
      .maybeSingle();

    if (!cc) {
      return { eligible: false, status: 'unavailable', reason: 'contribution_not_found' };
    }
    userId = cc.author_id;

    const { data: payload } = await supabase
      .from('contribution_payloads')
      .select('body_text')
      .eq('contribution_id', cc.id)
      .maybeSingle();

    let sourceUrl = '';
    if (cc.source_item_type === 'source_card' && cc.source_item_id) {
      const { data: linked } = await supabase
        .from('source_cards')
        .select('url')
        .eq('id', cc.source_item_id)
        .maybeSingle();
      sourceUrl = linked?.url ?? '';
    }

    targetText = {
      id: cc.id,
      text: payload?.body_text || sourceUrl || '',
      authorId: cc.author_id,
    };
  }

  const sources = await buildRetrievedSourceSet(job, supabase);

  if (job.job_type === 'capture_snapshot') {
    return {
      eligible: true,
      request: {
        kind: 'capture_snapshot',
        promptVersion: job.prompt_version,
        target: targetText,
        sources,
      },
      userId,
      sources,
    };
  }

  // Opening presentation
  return {
    eligible: true,
    request: {
      kind: 'opening_presentation',
      promptVersion: job.prompt_version,
      target: targetText,
      capture: null,
      sources,
      perspectives: [],
    },
    userId,
    sources,
  };
}
