// Icon tokens (Req 18.9): one line-icon family (lucide-react, wrapped by src/components/ui/Icon.tsx)
// with one stroke width and three sizes. Pure data.

export const ICON_STROKE_WIDTH = 1.75;

/** Icon sizes in px (design "Icon family": 16/20/24). */
export const iconSizes = { sm: 16, md: 20, lg: 24 } as const;
export type IconSize = keyof typeof iconSizes;
