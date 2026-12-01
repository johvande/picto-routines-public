// What a render printed with less than the rules ask, for the editor to show (A11Y-03,
// PDF-06). Step IDs and codes only, never labels (CLAUDE.md section 9).

export type RenderWarningCode =
  /** Even 12 pt needed more than 2 lines, or one word is wider than the label area: cut. */
  | 'label-truncated'
  /** `colourMode: bw`: a parent photo prints as uploaded (PIC-09), in colour. */
  | 'photo-in-colour';

export interface RenderWarning {
  code: RenderWarningCode;
  stepId: string;
}
