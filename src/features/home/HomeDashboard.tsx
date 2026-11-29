'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';

import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Icon, type IconName } from '@/components/ui/Icon';
import { LinkButton } from '@/components/ui/LinkButton';
import { StatusLabel } from '@/components/ui/StatusLabel';
import { Heading, Text } from '@/components/ui/Text';
import { BRAND } from '@/config/brand';
import type { ApiResult } from '@/features/capsules/capsuleApi';
import { listUserInvitations, type UserInvitationItem } from '@/features/invitations/invitationApi';
import { getArchivePulseSection } from './homeApi';
import type {
  ArchivePulseSectionKey,
  FillingCapsuleItem,
  FollowedEventItem,
  GroupActivityItem,
  HomeDashboardInitialData,
  RecentPublicCapsuleItem,
  SectionState,
  UpcomingOpeningItem,
} from './types';

const PROMPT_STORAGE_KEY = 'thentide_home_prompt_dismissed';
const REFLECTIVE_PROMPT = 'What do you expect to be different by this time next year?'; // 57 chars <= 200 (Req 15.3)

function formatOpeningCountdown(opensAtStr: string, nowMs: number): string {
  const target = new Date(opensAtStr);
  const diffMs = target.getTime() - nowMs;
  if (diffMs <= 0) return 'Opening now';
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days === 0) {
    const hours = Math.floor(diffMs / (1000 * 60 * 60));
    if (hours === 0) {
      const mins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
      return `Opens in ${mins}m`;
    }
    return `Opens in ${hours}h`;
  }
  if (days === 1) return 'Opens tomorrow';
  return `Opens in ${days} days`;
}

function formatSealingCountdown(deadlineStr: string | null | undefined, nowMs: number): string | null {
  if (!deadlineStr) return null;
  const target = new Date(deadlineStr);
  const diffMs = target.getTime() - nowMs;
  if (diffMs <= 0) return 'Sealing deadline passed';
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (days === 0) return 'Seals today';
  if (days === 1) return 'Seals tomorrow';
  return `Seals in ${days} days`;
}

function formatHomeDate(isoStr: string, useLocalTimeZone: boolean): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: useLocalTimeZone ? undefined : 'UTC',
    }).format(new Date(isoStr));
  } catch {
    return isoStr.slice(0, 10);
  }
}

function toInitialSectionState<T>(
  res?: ApiResult<{ items: T[]; nextCursor: string | null }>,
): SectionState<T> {
  if (!res) {
    return {
      status: 'loading',
      items: [],
      errorMessage: null,
      cursor: null,
      hasMore: false,
    };
  }
  if (res.ok) {
    return {
      status: 'success',
      items: res.value.items,
      errorMessage: null,
      cursor: res.value.nextCursor,
      hasMore: res.value.nextCursor !== null,
    };
  }
  return {
    status: 'error',
    items: [],
    errorMessage: res.error.message,
    cursor: null,
    hasMore: false,
  };
}

function toInitialInvitationsState(res?: ApiResult<UserInvitationItem[]>): {
  status: 'loading' | 'success' | 'error';
  items: UserInvitationItem[];
  errorMessage: string | null;
} {
  if (!res) {
    return {
      status: 'loading',
      items: [],
      errorMessage: null,
    };
  }
  if (res.ok) {
    return {
      status: 'success',
      items: res.value.filter((i) => i.status === 'INVITED'),
      errorMessage: null,
    };
  }
  return {
    status: 'error',
    items: [],
    errorMessage: res.error.message,
  };
}

interface SectionContainerProps {
  id: string;
  icon: IconName;
  title: string;
  count?: number;
  status: 'loading' | 'success' | 'error';
  errorMessage: string | null;
  onRetry: () => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  isLoadingMore?: boolean;
  children: React.ReactNode;
}

function SectionContainer({
  id,
  icon,
  title,
  count,
  status,
  errorMessage,
  onRetry,
  hasMore,
  onLoadMore,
  isLoadingMore,
  children,
}: SectionContainerProps) {
  return (
    <Card as="section" aria-labelledby={id} className="flex flex-col gap-4 p-5 bg-surface border-border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-2">
          <Icon name={icon} className="text-now-text" />
          <Heading as="h2" id={id} variant="heading" className="text-lg font-semibold text-text">
            {title}
          </Heading>
          {typeof count === 'number' && count > 0 ? (
            <span className="text-xs font-mono text-text-muted">({count})</span>
          ) : null}
        </div>
      </div>

      {status === 'loading' ? (
        <div className="py-6 text-center text-sm text-text-muted">Loading section...</div>
      ) : status === 'error' ? (
        <div className="flex flex-col items-start gap-3 rounded-control border border-danger/30 bg-surface-alt p-4">
          <div className="flex items-center gap-2 text-sm text-text">
            <Icon name="octagon-alert" className="text-danger shrink-0" />
            <span>{errorMessage ?? 'Could not load this section.'}</span>
          </div>
          <Button variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          {children}
          {hasMore && onLoadMore ? (
            <div className="pt-2 flex justify-center">
              <Button variant="quiet" onClick={onLoadMore} loading={isLoadingMore} loadingLabel="Loading...">
                Load more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}

export interface HomeDashboardProps {
  initialData?: HomeDashboardInitialData;
  renderedAtIso?: string;
}

export function HomeDashboard({ initialData, renderedAtIso }: HomeDashboardProps) {
  const [promptDismissed, setPromptDismissed] = useState<boolean>(true);
  const [hydrated, setHydrated] = useState(false);
  const initialNowMs = renderedAtIso ? Date.parse(renderedAtIso) : 0;
  const [nowMs, setNowMs] = useState<number>(() =>
    Number.isFinite(initialNowMs) && initialNowMs > 0 ? initialNowMs : Date.now(),
  );
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Archive pulse section states (pre-hydrated from SSR when initialData is passed)
  const [filling, setFilling] = useState<SectionState<FillingCapsuleItem>>(() =>
    toInitialSectionState(initialData?.filling),
  );

  const [upcoming, setUpcoming] = useState<SectionState<UpcomingOpeningItem>>(() =>
    toInitialSectionState(initialData?.upcoming),
  );

  const [groupActivity, setGroupActivity] = useState<SectionState<GroupActivityItem>>(() =>
    toInitialSectionState(initialData?.groupActivity),
  );

  const [invitations, setInvitations] = useState(() =>
    toInitialInvitationsState(initialData?.invitations),
  );

  const [followedEvents, setFollowedEvents] = useState<SectionState<FollowedEventItem>>(() =>
    toInitialSectionState(initialData?.followedEvents),
  );

  const [recentPublic, setRecentPublic] = useState<SectionState<RecentPublicCapsuleItem>>(() =>
    toInitialSectionState(initialData?.recentPublic),
  );

  const [loadingMore, setLoadingMore] = useState<Record<ArchivePulseSectionKey, boolean>>({
    filling_capsules: false,
    upcoming_openings: false,
    group_activity: false,
    followed_events: false,
    recent_public_capsules: false,
  });

  // Client hydration + prompt persistence check
  useEffect(() => {
    setHydrated(true);
    setNowMs(Date.now());
    try {
      const dismissed = localStorage.getItem(PROMPT_STORAGE_KEY);
      setPromptDismissed(dismissed === 'true');
    } catch {
      setPromptDismissed(false);
    }
  }, []);

  const handleDismissPrompt = () => {
    try {
      localStorage.setItem(PROMPT_STORAGE_KEY, 'true');
    } catch {
      // Ignored if storage is unavailable
    }
    setPromptDismissed(true);
  };

  // Section fetchers (independent error boundaries, Req 15.5, 15.9)
  const fetchFilling = useCallback(async (cursor: string | null = null) => {
    if (!cursor) setFilling((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    else setLoadingMore((prev) => ({ ...prev, filling_capsules: true }));

    const res = await getArchivePulseSection<FillingCapsuleItem>('filling_capsules', cursor);
    if (!isMountedRef.current) return;
    if (res.ok) {
      setFilling((prev) => ({
        status: 'success',
        items: cursor ? [...prev.items, ...res.value.items] : res.value.items,
        errorMessage: null,
        cursor: res.value.nextCursor,
        hasMore: res.value.nextCursor !== null,
      }));
    } else {
      setFilling((prev) => ({
        ...prev,
        status: cursor ? 'success' : 'error',
        errorMessage: res.error.message,
      }));
    }
    setLoadingMore((prev) => ({ ...prev, filling_capsules: false }));
  }, []);

  const fetchUpcoming = useCallback(async (cursor: string | null = null) => {
    if (!cursor) setUpcoming((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    else setLoadingMore((prev) => ({ ...prev, upcoming_openings: true }));

    const res = await getArchivePulseSection<UpcomingOpeningItem>('upcoming_openings', cursor);
    if (!isMountedRef.current) return;
    if (res.ok) {
      setUpcoming((prev) => ({
        status: 'success',
        items: cursor ? [...prev.items, ...res.value.items] : res.value.items,
        errorMessage: null,
        cursor: res.value.nextCursor,
        hasMore: res.value.nextCursor !== null,
      }));
    } else {
      setUpcoming((prev) => ({
        ...prev,
        status: cursor ? 'success' : 'error',
        errorMessage: res.error.message,
      }));
    }
    setLoadingMore((prev) => ({ ...prev, upcoming_openings: false }));
  }, []);

  const fetchGroupActivity = useCallback(async (cursor: string | null = null) => {
    if (!cursor) setGroupActivity((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    else setLoadingMore((prev) => ({ ...prev, group_activity: true }));

    const res = await getArchivePulseSection<GroupActivityItem>('group_activity', cursor);
    if (!isMountedRef.current) return;
    if (res.ok) {
      setGroupActivity((prev) => ({
        status: 'success',
        items: cursor ? [...prev.items, ...res.value.items] : res.value.items,
        errorMessage: null,
        cursor: res.value.nextCursor,
        hasMore: res.value.nextCursor !== null,
      }));
    } else {
      setGroupActivity((prev) => ({
        ...prev,
        status: cursor ? 'success' : 'error',
        errorMessage: res.error.message,
      }));
    }
    setLoadingMore((prev) => ({ ...prev, group_activity: false }));
  }, []);

  const fetchInvitations = useCallback(async () => {
    setInvitations((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    const res = await listUserInvitations();
    if (!isMountedRef.current) return;
    if (res.ok) {
      const pending = res.value.filter((i) => i.status === 'INVITED');
      setInvitations({
        status: 'success',
        items: pending,
        errorMessage: null,
      });
    } else {
      setInvitations({
        status: 'error',
        items: [],
        errorMessage: res.error.message,
      });
    }
  }, []);

  const fetchFollowedEvents = useCallback(async (cursor: string | null = null) => {
    if (!cursor) setFollowedEvents((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    else setLoadingMore((prev) => ({ ...prev, followed_events: true }));

    const res = await getArchivePulseSection<FollowedEventItem>('followed_events', cursor);
    if (!isMountedRef.current) return;
    if (res.ok) {
      setFollowedEvents((prev) => ({
        status: 'success',
        items: cursor ? [...prev.items, ...res.value.items] : res.value.items,
        errorMessage: null,
        cursor: res.value.nextCursor,
        hasMore: res.value.nextCursor !== null,
      }));
    } else {
      setFollowedEvents((prev) => ({
        ...prev,
        status: cursor ? 'success' : 'error',
        errorMessage: res.error.message,
      }));
    }
    setLoadingMore((prev) => ({ ...prev, followed_events: false }));
  }, []);

  const fetchRecentPublic = useCallback(async (cursor: string | null = null) => {
    if (!cursor) setRecentPublic((prev) => ({ ...prev, status: 'loading', errorMessage: null }));
    else setLoadingMore((prev) => ({ ...prev, recent_public_capsules: true }));

    const res = await getArchivePulseSection<RecentPublicCapsuleItem>('recent_public_capsules', cursor);
    if (!isMountedRef.current) return;
    if (res.ok) {
      setRecentPublic((prev) => ({
        status: 'success',
        items: cursor ? [...prev.items, ...res.value.items] : res.value.items,
        errorMessage: null,
        cursor: res.value.nextCursor,
        hasMore: res.value.nextCursor !== null,
      }));
    } else {
      setRecentPublic((prev) => ({
        ...prev,
        status: cursor ? 'success' : 'error',
        errorMessage: res.error.message,
      }));
    }
    setLoadingMore((prev) => ({ ...prev, recent_public_capsules: false }));
  }, []);

  // Client fallback load only when SSR initialData was not supplied
  useEffect(() => {
    if (initialData) return;
    void fetchFilling();
    void fetchUpcoming();
    void fetchGroupActivity();
    void fetchInvitations();
    void fetchFollowedEvents();
    void fetchRecentPublic();
  }, [
    initialData,
    fetchFilling,
    fetchUpcoming,
    fetchGroupActivity,
    fetchInvitations,
    fetchFollowedEvents,
    fetchRecentPublic,
  ]);

  // Combined Section 3 status: avoid flashing empty during loading or swallowing single-source errors.
  const hasGroupSectionItems = groupActivity.items.length > 0 || invitations.items.length > 0;
  const groupSectionBothLoading =
    (groupActivity.status === 'loading' || invitations.status === 'loading') &&
    !hasGroupSectionItems &&
    groupActivity.status !== 'error' &&
    invitations.status !== 'error';

  const groupSectionHardError =
    (groupActivity.status === 'error' && invitations.status === 'error') ||
    (groupActivity.status === 'error' && invitations.status !== 'loading' && invitations.items.length === 0) ||
    (invitations.status === 'error' && groupActivity.status !== 'loading' && groupActivity.items.length === 0);

  const groupSectionStatus: 'loading' | 'success' | 'error' = groupSectionHardError
    ? 'error'
    : groupSectionBothLoading
      ? 'loading'
      : 'success';

  const groupSectionErrorMessage =
    groupActivity.errorMessage ?? invitations.errorMessage ?? 'Could not load this section.';

  // Guided empty state check (Req 15.7, 15.8):
  // When all sections have loaded with success and 0 items.
  const allLoaded =
    filling.status === 'success' &&
    upcoming.status === 'success' &&
    groupActivity.status === 'success' &&
    invitations.status === 'success' &&
    followedEvents.status === 'success' &&
    recentPublic.status === 'success';

  const isCompletelyEmpty =
    allLoaded &&
    filling.items.length === 0 &&
    upcoming.items.length === 0 &&
    groupActivity.items.length === 0 &&
    invitations.items.length === 0 &&
    followedEvents.items.length === 0 &&
    recentPublic.items.length === 0;

  return (
    <div className="flex min-w-0 flex-col gap-8 max-w-4xl mx-auto w-full px-4 py-8">
      {/* Brand Header & Tagline (Req 15.2) */}
      <header className="flex flex-col gap-3">
        <Text as="p" variant="label" tone="default" className="uppercase tracking-wide">
          Archive Pulse
        </Text>
        <Heading as="h1" variant="display" className="text-3xl font-bold tracking-tight text-text">
          Welcome back.
        </Heading>
        <Text variant="heading" tone="default" data-testid="tagline" className="font-normal text-text-muted">
          {BRAND.tagline}
        </Text>
        <span aria-hidden="true" className="block h-1 w-16 rounded-full bg-now" />
      </header>

      {/* Reflective Prompt (Req 15.3: at most 200 characters, dismissible) */}
      {!promptDismissed ? (
        <Card as="aside" aria-labelledby="prompt-title" className="relative flex flex-col gap-3 p-5 bg-surface border-border">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Icon name="quote" className="text-accent-text" />
              <Heading as="h2" id="prompt-title" variant="heading" className="text-sm font-semibold uppercase tracking-wider text-text">
                A question for today
              </Heading>
            </div>
            <button
              type="button"
              onClick={handleDismissPrompt}
              aria-label="Dismiss prompt"
              className="inline-flex size-11 items-center justify-center rounded-control text-text hover:bg-surface-alt focus-visible:outline-2 focus-visible:outline-accent"
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
          <Text variant="heading" className="font-normal text-text">
            {REFLECTIVE_PROMPT}
          </Text>
          <div className="pt-2">
            <LinkButton href="/create" icon="plus" variant="secondary">
              Start a capsule
            </LinkButton>
          </div>
        </Card>
      ) : null}

      {/* Guided Empty State (Req 15.7, 15.8) */}
      {isCompletelyEmpty ? (
        <Card className="flex flex-col items-center text-center p-8 gap-5 bg-surface border-border">
          <div className="p-4 rounded-full bg-surface-alt text-accent-text">
            <Icon name="archive" size="lg" />
          </div>
          <div className="flex flex-col gap-2 max-w-md">
            <Heading as="h2" variant="heading" className="text-xl font-semibold text-text">
              Begin your personal archive
            </Heading>
            <Text tone="muted" className="text-sm">
              Your archive is currently quiet. Seal expectations, milestones, and reflections until their agreed Unlock Day.
            </Text>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <LinkButton href="/create/personal" icon="plus" variant="primary">
              Create a personal capsule
            </LinkButton>
            <LinkButton href="/create/group" icon="users" variant="secondary">
              Start a group capsule
            </LinkButton>
            <LinkButton href="/explore" icon="compass" variant="quiet">
              Explore public archives
            </LinkButton>
          </div>
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {/* Section 1: Filling Capsules (Req 15.4) */}
          <SectionContainer
            id="filling-title"
            icon="archive"
            title="Capsules Currently Filling"
            count={filling.items.length}
            status={filling.status}
            errorMessage={filling.errorMessage}
            onRetry={() => fetchFilling()}
            hasMore={filling.hasMore}
            onLoadMore={() => fetchFilling(filling.cursor)}
            isLoadingMore={loadingMore.filling_capsules}
          >
            {filling.items.length === 0 ? (
              <p className="py-2 text-sm text-text-muted">No capsules are currently filling.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {filling.items.map((item) => {
                  const sealingText = formatSealingCountdown(item.sealing_deadline_at, nowMs);
                  const detailHref = item.kind === 'group' ? `/groups/${item.id}` : `/capsules/${item.id}`;
                  return (
                    <li key={item.id}>
                      <Card className="p-4 flex flex-col justify-between gap-3 h-full bg-surface-alt border-border">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <Badge tone="neutral">{item.kind}</Badge>
                            <StatusLabel kind="filling" label="Filling" />
                          </div>
                          <Heading as="h3" variant="heading" className="text-base font-semibold text-text">
                            {item.title}
                          </Heading>
                          {item.description ? (
                            <Text tone="muted" className="text-xs line-clamp-2">
                              {item.description}
                            </Text>
                          ) : null}
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-border text-xs text-text-muted">
                          <span>{sealingText ?? 'Drafting'}</span>
                          <Link href={detailHref as `/capsules/${string}`} className="text-accent-text hover:underline font-medium">
                            Open →
                          </Link>
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionContainer>

          {/* Section 2: Upcoming Openings (Req 15.4, 15.10: countdown timers) */}
          <SectionContainer
            id="upcoming-title"
            icon="calendar"
            title="Upcoming Openings"
            count={upcoming.items.length}
            status={upcoming.status}
            errorMessage={upcoming.errorMessage}
            onRetry={() => fetchUpcoming()}
            hasMore={upcoming.hasMore}
            onLoadMore={() => fetchUpcoming(upcoming.cursor)}
            isLoadingMore={loadingMore.upcoming_openings}
          >
            {upcoming.items.length === 0 ? (
              <p className="py-2 text-sm text-text-muted">No upcoming openings scheduled.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {upcoming.items.map((item) => {
                  const countdownText = formatOpeningCountdown(item.opens_at, nowMs);
                  const detailHref = item.kind === 'group' ? `/groups/${item.id}` : `/capsules/${item.id}`;
                  return (
                    <li key={item.id}>
                      <Card className="p-4 flex flex-col justify-between gap-3 h-full bg-surface-alt border-border">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <Badge tone="accent">{countdownText}</Badge>
                            <StatusLabel kind="sealed" label="Sealed" />
                          </div>
                          <Heading as="h3" variant="heading" className="text-base font-semibold text-text">
                            {item.title}
                          </Heading>
                          <Text tone="muted" className="text-xs">
                            Scheduled: {formatHomeDate(item.opens_at, hydrated)}
                          </Text>
                        </div>
                        <div className="flex justify-end pt-2 border-t border-border text-xs">
                          <Link href={detailHref as `/capsules/${string}`} className="text-accent-text hover:underline font-medium">
                            Inspect capsule →
                          </Link>
                        </div>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionContainer>

          {/* Section 3: Group Activity and Invitations (Req 15.4) */}
          <SectionContainer
            id="groups-title"
            icon="users"
            title="Group Activity and Invitations"
            count={groupActivity.items.length + invitations.items.length}
            status={groupSectionStatus}
            errorMessage={groupSectionErrorMessage}
            onRetry={() => {
              if (groupActivity.status === 'error' || invitations.status !== 'error') {
                void fetchGroupActivity();
              }
              if (invitations.status === 'error' || groupActivity.status !== 'error') {
                void fetchInvitations();
              }
            }}
            hasMore={groupActivity.hasMore}
            onLoadMore={() => fetchGroupActivity(groupActivity.cursor)}
            isLoadingMore={loadingMore.group_activity}
          >
            {/* Inline partial-source error alerts when one source returned items and the other failed */}
            {invitations.status === 'error' ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/30 bg-surface-alt p-3 text-sm text-text">
                <div className="flex items-center gap-2">
                  <Icon name="octagon-alert" className="text-danger shrink-0" />
                  <span>{invitations.errorMessage ?? 'Could not load invitations.'}</span>
                </div>
                <Button variant="secondary" onClick={() => fetchInvitations()}>
                  Retry
                </Button>
              </div>
            ) : null}

            {groupActivity.status === 'error' ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/30 bg-surface-alt p-3 text-sm text-text">
                <div className="flex items-center gap-2">
                  <Icon name="octagon-alert" className="text-danger shrink-0" />
                  <span>{groupActivity.errorMessage ?? 'Could not load group activity.'}</span>
                </div>
                <Button variant="secondary" onClick={() => fetchGroupActivity()}>
                  Retry
                </Button>
              </div>
            ) : null}

            {/* Pending Invitations list */}
            {invitations.items.length > 0 ? (
              <div className="flex flex-col gap-2 pb-3 mb-3 border-b border-border">
                <Text variant="label" className="text-xs uppercase tracking-wider text-text font-semibold">
                  Pending Invitations ({invitations.items.length})
                </Text>
                <div className="grid gap-2">
                  {invitations.items.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between p-3 rounded-control bg-surface-alt border border-accent/30 text-sm"
                    >
                      <div className="flex flex-col">
                        <span className="font-medium text-text">Group Invitation</span>
                        <span className="text-xs text-text-muted">Awaiting your response</span>
                      </div>
                      <LinkButton href={`/invitations/${inv.id}` as `/invitations/${string}`} variant="secondary">
                        View invitation
                      </LinkButton>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {!hasGroupSectionItems ? (
              <p className="py-2 text-sm text-text-muted">No active group capsules or invitations.</p>
            ) : groupActivity.items.length > 0 ? (
              <ul className="grid gap-3 sm:grid-cols-2">
                {groupActivity.items.map((item) => (
                  <li key={item.id}>
                    <Card className="p-4 flex flex-col justify-between gap-3 h-full bg-surface-alt border-border">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs uppercase font-mono text-text-muted">Group</span>
                          <StatusLabel kind={item.status === 'OPENED' ? 'opened' : item.status === 'SEALED' ? 'sealed' : 'filling'} label={item.status} />
                        </div>
                        <Heading as="h3" variant="heading" className="text-base font-semibold text-text">
                          {item.title}
                        </Heading>
                      </div>
                      <div className="flex justify-end pt-2 border-t border-border text-xs">
                        <Link href={`/groups/${item.id}` as `/groups/${string}`} className="text-accent-text hover:underline font-medium">
                          View group →
                        </Link>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            ) : null}
          </SectionContainer>

          {/* Section 4: Followed Event Rooms (Req 15.4, 26.11) */}
          <SectionContainer
            id="events-title"
            icon="radio"
            title="Followed Event Rooms"
            count={followedEvents.items.length}
            status={followedEvents.status}
            errorMessage={followedEvents.errorMessage}
            onRetry={() => fetchFollowedEvents()}
            hasMore={followedEvents.hasMore}
            onLoadMore={() => fetchFollowedEvents(followedEvents.cursor)}
            isLoadingMore={loadingMore.followed_events}
          >
            {followedEvents.items.length === 0 ? (
              <p className="py-2 text-sm text-text-muted">You are not following any Event Rooms yet.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {followedEvents.items.map((event) => (
                  <li key={event.id}>
                    <Card className="p-4 flex flex-col justify-between gap-3 h-full bg-surface-alt border-border">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="neutral">{event.category}</Badge>
                          <span className="text-xs font-mono font-semibold uppercase px-2 py-0.5 rounded-chip bg-surface text-text">
                            {event.phase}
                          </span>
                        </div>
                        <Heading as="h3" variant="heading" className="text-base font-semibold text-text">
                          {event.title}
                        </Heading>
                      </div>
                      <div className="flex justify-end pt-2 border-t border-border text-xs">
                        <Link href={`/events/${event.slug}` as `/events/${string}`} className="text-accent-text hover:underline font-medium">
                          Enter room →
                        </Link>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </SectionContainer>

          {/* Section 5: Recently Opened Public Capsules (Req 15.4, 15.5: past 30 days) */}
          <SectionContainer
            id="recent-title"
            icon="lock-open"
            title="Recently Opened Public Capsules"
            count={recentPublic.items.length}
            status={recentPublic.status}
            errorMessage={recentPublic.errorMessage}
            onRetry={() => fetchRecentPublic()}
            hasMore={recentPublic.hasMore}
            onLoadMore={() => fetchRecentPublic(recentPublic.cursor)}
            isLoadingMore={loadingMore.recent_public_capsules}
          >
            {recentPublic.items.length === 0 ? (
              <p className="py-2 text-sm text-text-muted">No public capsules have opened in the past 30 days.</p>
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {recentPublic.items.map((item) => (
                  <li key={item.id}>
                    <Card className="p-4 flex flex-col justify-between gap-3 h-full bg-surface-alt border-border">
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <StatusLabel kind="opened" label="Opened" />
                          <span className="text-xs text-text-muted">
                            {item.contribution_count} {item.contribution_count === 1 ? 'record' : 'records'}
                          </span>
                        </div>
                        <Heading as="h3" variant="heading" className="text-base font-semibold text-text">
                          {item.title}
                        </Heading>
                        <Text tone="muted" className="text-xs">
                          Opened: {formatHomeDate(item.opens_at, hydrated)}
                        </Text>
                      </div>
                      <div className="flex justify-end pt-2 border-t border-border text-xs">
                        <Link href={`/explore/capsules/${item.id}` as `/explore/capsules/${string}`} className="text-accent-text hover:underline font-medium">
                          View public output →
                        </Link>
                      </div>
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </SectionContainer>
        </div>
      )}
    </div>
  );
}
