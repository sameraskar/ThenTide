// Human-readable contract printer (Req 25.4, 5.6, 5.7, 28.10, design.md "Contract canonical format").
// Pure TypeScript: no React, Next.js, DOM or Supabase imports.

import { formatLocal } from '../dates/formatting';
import type { ContractText, ContractVersion, PrintContext } from './types';

const HORIZON_LABELS: Record<string, string> = {
  P30D: '30 days',
  P6M: '6 months',
  P1Y: '1 year',
  P3Y: '3 years',
  P5Y: '5 years',
};

const FILLING_LABELS: Record<string, string> = {
  P7D: '7 days',
  P30D: '30 days',
};

const VISIBILITY_LABELS: Record<string, string> = {
  GROUP_PRIVATE: 'Group-private (visible only to accepted members after opening)',
  PUBLIC_ON_OPENING: 'Public on opening (eligible contributions visible on public timeline and explore)',
};

const TYPE_LABELS: Record<string, string> = {
  text: 'Text reflections',
  prediction: 'Time-locked expectations',
  photo: 'Photo attachments',
  source_link: 'External source references',
  video_link: 'Video links',
};

/**
 * Generates structured, human-readable contract terms for a capsule contract version (Req 25.4).
 */
export function printContract(c: ContractVersion, ctx: PrintContext = {}): ContractText {
  const deadlineDate = new Date(c.sealingDeadline);
  const formattedDeadline = formatLocal(deadlineDate, ctx.timeZone);

  const horizonLabel = HORIZON_LABELS[c.openingHorizon] ?? c.openingHorizon;
  const fillingLabel = FILLING_LABELS[c.fillingPeriod] ?? c.fillingPeriod;
  const visibilityLabel = VISIBILITY_LABELS[c.visibility] ?? c.visibility;
  const typesList = c.allowedTypes.map((t) => TYPE_LABELS[t] ?? t).join(', ');

  const sections = [
    {
      title: 'Contract Terms & Identity',
      lines: [
        `Contract version: ${c.version} (${c.schema})`,
        `Filling window: ${fillingLabel}`,
        `Sealing deadline: ${formattedDeadline}`,
        `Opening horizon: ${horizonLabel} after sealing`,
        `Visibility upon opening: ${visibilityLabel}`,
        `Allowed contribution types: ${typesList}`,
        c.linkedEventId ? `Linked public event: ${c.linkedEventId}` : 'Linked public event: None',
      ],
    },
    {
      title: 'Opening Date & Sealing Rules',
      lines: [
        'Opening date rule: Sealing timestamp plus the agreed opening horizon.',
        ctx.opensAt
          ? `Calculated opening timestamp: ${formatLocal(ctx.opensAt, ctx.timeZone)}`
          : 'Exact opening timestamp will be locked permanently at the moment of sealing.',
        'Immutability: All contract terms, contributions, and the member roster become strictly immutable once sealed.',
      ],
    },
    {
      title: 'Membership & Voting Rights',
      lines: [
        'Equal rights: Every accepted member has equal voting rights, whether or not they contributed content.',
        'Unanimous early opening: Early opening requires unanimous approval from every accepted member on the frozen roster.',
        'Minimum membership: At least 2 accepted members are required at the sealing deadline; capsules with fewer members are cancelled.',
      ],
    },
    {
      title: 'Privacy & Content Consents',
      lines: [
        'Sealed secrecy: Contribution contents are sealed and unreadable by anyone—including administrators—until opening.',
        'Publication consent: Individual contributors retain full ownership and control over whether their records are published publicly.',
        'AI processing rule: Each contributor independently controls AI processing consent for their own records; private capsule contents are never sent to AI providers.',
      ],
    },
  ];

  return { sections };
}
