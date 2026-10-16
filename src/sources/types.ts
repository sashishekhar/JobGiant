/** Everything a job source hands to the pipeline, before any filtering. */

export type AtsType = "greenhouse" | "lever" | "ashby";
export type WorkplaceType = "remote" | "hybrid" | "onsite";

export interface RawSalary {
  min?: number;
  max?: number;
  currency?: string;
  period?: "year" | "month" | "hour";
  raw?: string; // as published, e.g. "$120k – $150k"
}

export interface RawJob {
  source: string; // "greenhouse", "himalayas", ...
  sourceJobId: string; // unique within the source
  company: { name: string; atsType?: AtsType; atsToken?: string };
  title: string;
  url: string; // the posting page
  applyUrl?: string;
  locationRaw: string; // "" when the source gives none
  workplaceType?: WorkplaceType;
  locationRestrictions?: string[]; // countries a remote role is open to
  salary?: RawSalary;
  jdText: string;
  postedAt?: Date;
  tags?: string[];
  yoe?: { min?: number; max?: number }; // experience the posting asks for, when stated
  level?: string; // seniority as the source labels it, e.g. "entry level", "mid-senior level"
}
