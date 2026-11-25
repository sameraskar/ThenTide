import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/page/PageHeader';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Icon } from '@/components/ui/Icon';
import { Heading, Text } from '@/components/ui/Text';
import { getAnnualRecord } from '@/features/annualRecord/annualRecordApi';
import { parseAnnualRecordYear } from '@/features/routing/params';
import { pageMetadata } from '@/features/seo/metadata';

/** Req 22.9 / 22.11 empty-state message. */
const ANNUAL_RECORD_EMPTY_MESSAGE = 'No public records are available for this year.';

export async function generateMetadata({ params }: PageProps<'/annual-record/[year]'>): Promise<Metadata> {
  const year = parseAnnualRecordYear((await params).year);
  return pageMetadata({
    title: year === null ? 'Annual Record' : `Annual Record ${year}`,
    description: 'The Annual Record: public, opted-in contributions from one calendar year, seeded as a concept demonstration.',
    path: year === null ? '/explore' : `/annual-record/${year}`,
  });
}

function EmptyStateCard({ detail }: { detail?: string }) {
  return (
    <Card as="section" aria-labelledby="annual-empty" className="flex items-start gap-3 p-6 border-border bg-surface">
      <Icon name="info" className="mt-0.5 text-accent-text" />
      <div className="flex flex-col gap-1">
        <h2 id="annual-empty" className="font-display text-heading font-semibold text-text">
          {ANNUAL_RECORD_EMPTY_MESSAGE}
        </h2>
        {detail ? <Text tone="muted">{detail}</Text> : null}
      </div>
    </Card>
  );
}

// Req 22.11: a year that is not a four-digit integer shows the empty state and sends no query.
export default async function AnnualRecordPage({ params }: PageProps<'/annual-record/[year]'>) {
  const rawYear = (await params).year;
  const year = parseAnnualRecordYear(rawYear);

  if (year === null) {
    return (
      <div className="flex min-w-0 flex-col gap-8 max-w-4xl mx-auto w-full px-4 py-8">
        <PageHeader eyebrow="Annual Record" title="Annual Record" />
        <EmptyStateCard detail="The year in the address must be a four-digit number, for example 2026." />
      </div>
    );
  }

  // Fetch annual record and eligible contributions
  const record = await getAnnualRecord(year);

  // Req 22.9: if record does not exist or contains 0 eligible contributions, display empty-state
  if (!record || !record.items || record.items.length === 0) {
    return (
      <div className="flex min-w-0 flex-col gap-8 max-w-4xl mx-auto w-full px-4 py-8">
        <PageHeader eyebrow={`Annual Record · ${year}`} title={`The ${year} Record`} />
        <EmptyStateCard />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-8 max-w-4xl mx-auto w-full px-4 py-8">
      <div>
        <PageHeader eyebrow={`Annual Record · ${record.year}`} title={record.title} />

        {/* Req 22.8: Demo data label visible without scrolling at 360px and 390px viewports */}
        {record.is_demo_data ? (
          <div className="mt-2 flex items-center gap-2">
            <Badge tone="neutral" icon="info">
              Demo data
            </Badge>
            <span className="text-xs text-text-muted">Concept demonstration archive</span>
          </div>
        ) : null}
      </div>

      {record.editorial_summary ? (
        <Card className="p-4 bg-surface border-border">
          <Text className="text-sm italic text-text">{record.editorial_summary}</Text>
        </Card>
      ) : null}

      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <Heading as="h2" className="text-xl font-semibold text-text">
            Public Contributions ({record.items.length})
          </Heading>
          <span className="text-xs text-text-muted">Opted-in with public consent</span>
        </div>

        <div className="grid grid-cols-1 gap-4">
          {record.items.map((item) => (
            <Card key={item.id} className="p-5 flex flex-col gap-3 bg-surface border-border">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-text">{item.author?.display_name || 'Contributor'}</span>
                  {item.author?.handle ? (
                    <span className="text-xs text-text-muted">@{item.author.handle}</span>
                  ) : null}
                </div>
                <Badge tone="accent">{item.content_type}</Badge>
              </div>

              {item.body_text ? (
                <p className="text-sm text-text whitespace-pre-wrap">{item.body_text}</p>
              ) : null}

              <div className="flex items-center justify-between pt-2 border-t border-border text-xs text-text-muted">
                <span>
                  Opened in {record.year}
                </span>
                <Link
                  href={`/explore/capsules/${item.capsule_id}`}
                  className="text-accent-text hover:underline inline-flex items-center gap-1 font-medium"
                >
                  View original capsule →
                </Link>
              </div>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
