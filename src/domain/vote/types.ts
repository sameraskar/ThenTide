// src/domain/vote/types.ts
// Decision and status types for early-opening votes (Req 7.9, 7.13, 7.14, 7.16; design.md line 450).

export type Decision = 'ACCEPT' | 'REJECT';

export type EarlyOpenStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
