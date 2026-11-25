// Illustrative Past / Now / Future timeline for the landing preview and the Timeline stub (concept
// "My timeline"). Every entry is sample content with placeholder illustrations; no record is read. Real
// items come from the timeline RPC in task 9.14. Place on the page background (present marker text).
import { PlaceholderArt } from '@/components/page/PlaceholderArt';
import { TimelineCard, TimelineGroup, TimelineNode, TimelineSpine } from '@/components/timeline';
import type { HeadingLevel } from '@/components/ui/Text';
import { StatusLabel } from '@/components/ui/StatusLabel';

export interface SampleTimelineProps {
  /** Heading level of the Past / Now / Future chips. */
  groupHeadingAs?: HeadingLevel;
  /** Heading level of the card titles (one below the chips). */
  cardTitleAs?: HeadingLevel;
}

export function SampleTimeline({ groupHeadingAs = 'h2', cardTitleAs = 'h3' }: SampleTimelineProps) {
  return (
    <TimelineSpine label="Sample timeline">
      <TimelineGroup period="past" headingAs={groupHeadingAs}>
        <TimelineNode period="past" accessibleLabel="Opened 1 Jan 2025">
          <TimelineCard
            titleAs={cardTitleAs}
            media={<PlaceholderArt scene="city" description="city skyline at dusk" />}
            kicker="Platform capsule"
            title="The 2020s in hindsight"
            meta={<time dateTime="2025-01-01">Opened · 1 Jan 2025</time>}
            status={<StatusLabel kind="opened" />}
          />
        </TimelineNode>
      </TimelineGroup>
      <TimelineGroup
        period="now"
        headingAs={groupHeadingAs}
        present={{ dateTime: '2025-12-20', dateLabel: 'Sample date · 20 Dec 2025' }}
      >
        <TimelineNode period="now" accessibleLabel="Seals 20 Dec 2025">
          <TimelineCard
            titleAs={cardTitleAs}
            media={<PlaceholderArt scene="stadium" description="floodlit stadium" />}
            kicker="Event Room"
            title="The 2026 Cup Final"
            meta={<time dateTime="2025-12-20">Seals · 20 Dec 2025</time>}
            status={<StatusLabel kind="filling" label="Live" />}
          />
        </TimelineNode>
      </TimelineGroup>
      <TimelineGroup
        period="future"
        headingAs={groupHeadingAs}
        bridgeLabel="Sealed: a dashed bridge leads to the opening on 10 Apr 2030."
      >
        <TimelineNode period="future" accessibleLabel="Opens 10 Apr 2030">
          <TimelineCard
            titleAs={cardTitleAs}
            media={<PlaceholderArt scene="turbines" description="wind turbines on a hill at sunset" />}
            kicker="Group capsule"
            title="Our five-year questions"
            meta={<time dateTime="2030-04-10">Opens · 10 Apr 2030</time>}
            status={<StatusLabel kind="sealed" />}
          />
        </TimelineNode>
      </TimelineGroup>
    </TimelineSpine>
  );
}
