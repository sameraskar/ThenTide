// Pure reference implementation for Event follow state (Task 19.11, Property 24)
// Requirements: 26.4, 26.5. Follow and unfollow are idempotent.

export interface FollowState {
  // Set of `${userId}:${eventId}`
  follows: ReadonlySet<string>;
}

export function createEmptyFollowState(): FollowState {
  return { follows: new Set() };
}

export function followEvent(state: FollowState, userId: string, eventId: string): FollowState {
  const key = `${userId}:${eventId}`;
  if (state.follows.has(key)) {
    return state;
  }
  const next = new Set(state.follows);
  next.add(key);
  return { follows: next };
}

export function unfollowEvent(state: FollowState, userId: string, eventId: string): FollowState {
  const key = `${userId}:${eventId}`;
  if (!state.follows.has(key)) {
    return state;
  }
  const next = new Set(state.follows);
  next.delete(key);
  return { follows: next };
}

export function isFollowing(state: FollowState, userId: string, eventId: string): boolean {
  return state.follows.has(`${userId}:${eventId}`);
}
