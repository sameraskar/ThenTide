// Shared spine geometry (design "Timeline components"): a 2 px spine centred at x = 24 px, 12 px nodes on
// it, a 16 px connector from the node to the card, and cards starting at 48 px. Kept in one place so the
// spine, nodes, group headers and bridges line up. Positions only, no colours.

/** Absolute position of a 2 px vertical line on the spine (left edge at 23 px). */
export const SPINE_LINE = 'absolute left-[23px] top-0 bottom-0';

/** Left padding of every row so content starts after the connector (48 px). */
export const ROW_INSET = 'pl-12';

/** 12 px node centred on the spine. */
export const NODE_POSITION = 'absolute left-[18px] top-5 size-3';

/** 16 px horizontal connector from the node's right edge (30 px) towards the card (48 px). */
export const CONNECTOR_POSITION = 'absolute left-[30px] top-[25px] h-0.5 w-[18px]';

/** 16 px header marker centred on the spine. */
export const HEADER_MARKER_POSITION = 'absolute left-[16px] top-1/2 size-4 -translate-y-1/2';
