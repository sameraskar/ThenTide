// src/domain/ai/limits.ts
// Pure daily request limits and atomic reservation model (Req 12.26, 12.27; Property 44)

export interface ReservationState {
  usageDate: string; // YYYY-MM-DD
  globalRequests: number;
  userRequests: Map<string, number>;
}

export class DailyLimitsManager {
  private state: ReservationState;

  constructor(initialDate: string = '2026-11-21') {
    this.state = {
      usageDate: initialDate,
      globalRequests: 0,
      userRequests: new Map(),
    };
  }

  setDate(newDate: string): void {
    if (newDate !== this.state.usageDate) {
      this.state = {
        usageDate: newDate,
        globalRequests: 0,
        userRequests: new Map(),
      };
    }
  }

  getCurrentState(): { usageDate: string; globalRequests: number; userRequests: Record<string, number> } {
    const userRec: Record<string, number> = {};
    for (const [u, cnt] of this.state.userRequests.entries()) {
      userRec[u] = cnt;
    }
    return {
      usageDate: this.state.usageDate,
      globalRequests: this.state.globalRequests,
      userRequests: userRec,
    };
  }

  /**
   * Models the atomic conditional upsert of private.ai_reserve:
   * 1. Try increment global: requests < globalLimit
   * 2. If global fails -> return false
   * 3. If user provided: try increment user: requests < userLimit
   * 4. If user fails -> decrement global and return false
   * 5. Return true
   */
  reserve(userId: string | null, globalLimit: number, userLimit: number): boolean {
    if (this.state.globalRequests >= globalLimit) {
      return false;
    }

    // Speculatively increment global
    this.state.globalRequests++;

    if (userId !== null) {
      const current = this.state.userRequests.get(userId) ?? 0;
      if (current >= userLimit) {
        // Roll back global increment
        this.state.globalRequests--;
        return false;
      }
      this.state.userRequests.set(userId, current + 1);
    }

    return true;
  }
}
