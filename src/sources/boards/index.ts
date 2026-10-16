import type { RawJob } from "../types";
import { fetchApify } from "./apify";
import { fetchHimalayas } from "./himalayas";
import { fetchJobicy } from "./jobicy";
import { fetchJobSpy } from "./jobspy";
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
  // LinkedIn, Indeed, Naukri, Glassdoor (one run; jobs keep their own site as source)
  { name: "jobspy", fetch: fetchJobSpy },
  // Wellfound, Hirist, Internshala (paid per row, monthly budget cap)
  { name: "apify", fetch: fetchApify },
];
