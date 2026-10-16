/** One application form, whatever ATS it comes from. */

export type AtsType = "greenhouse" | "lever" | "ashby";

export interface AtsTarget {
  type: AtsType;
  board: string; // greenhouse board token / lever company / ashby org
  postingId: string;
}

export type FieldKind = "text" | "textarea" | "email" | "phone" | "number" | "file" | "select" | "multiselect" | "boolean" | "location";

export interface FormQuestion {
  key: string; // the field's name/id on the form, used to find it when filling
  label: string;
  required: boolean;
  kind: FieldKind;
  options?: string[]; // labels of the choices, for select / multiselect / boolean
}

export type AnswerSource = "profile" | "rule" | "approved" | "draft" | "missing";

export interface FilledAnswer {
  key: string;
  label: string;
  required: boolean;
  kind: FieldKind;
  /** text, chosen option label(s), "resume" for the resume upload, or null = leave empty */
  value: string | string[] | null;
  source: AnswerSource;
  /** true = must be approved by you before this form can be submitted automatically */
  needsReview: boolean;
  note?: string;
}
