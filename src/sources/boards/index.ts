import type { RawJob } from "../types";
import { fetchHimalayas } from "./himalayas";
import { fetchJobicy } from "./jobicy";
import { fetchRemoteOk } from "./remoteok";
import { fetchRemotive } from "./remotive";
import { fetchWwr } from "./wwr";

/** Job boards fetched as a whole every run (as opposed to per-company ATS boards). */
export const BOARDS: { name: string; fetch: () => Promise<RawJob[]> }[] = [
  { name: "himalayas", fetch: fetchHimalayas },
  { name: "remoteok", fetch: fetchRemoteOk },
  { name: "remotive", fetch: fetchRemotive },
  { name: "jobicy", fetch: fetchJobicy },
  { name: "wwr", fetch: fetchWwr },
];
