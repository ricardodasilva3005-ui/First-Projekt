export interface Part {
  id: number;
  name: string;
  /** Filament slot 1..16 */
  slot: number;
  visible: boolean;
  pos: Float32Array;
  tri: Uint32Array;
  /** Slot per triangle; 0 = use the part's slot. null = unpainted. */
  paint: Uint8Array | null;
}

export interface Model {
  parts: Part[];
  /** colors[slot - 1] = '#rrggbb' */
  colors: string[];
  notes: string[];
}

export const MAX_SLOT = 16;

/** An error whose message can be shown to the user as is. */
export class TeiloError extends Error {}

export const DEFAULT_COLORS = [
  '#e8e6df', '#d8412f', '#2b6fd6', '#f2b705', '#2e9e5b', '#1f2328', '#f07f2e', '#8d4fc4',
  '#23b5b5', '#e667a3', '#8a5a35', '#9aa3ab', '#a7d129', '#123c69', '#f6cfa8', '#6b1f2a',
];
