import type { CareerSite } from "@/lib/config";
import { fetchAmazon } from "./amazon";
import { fetchAtlassian } from "./atlassian";
import { fetchGoogle } from "./google";
import type { SiteResult, TitleFilter } from "./shared";
import { fetchWorkday } from "./workday";

/**
 * Big companies' own careers sites (config/sources.yaml → careers). They don't
 * use Greenhouse / Lever / Ashby, so their jobs otherwise only arrive late and
 * partly through LinkedIn and Indeed. Read-only: applying there needs an
 * account, so these jobs get a tailored resume and an apply kit.
 */

const FETCHERS: Record<CareerSite["type"], (site: CareerSite, titleOk: TitleFilter) => Promise<SiteResult>> = {
  workday: fetchWorkday,
  amazon: fetchAmazon,
  google: fetchGoogle,
  atlassian: fetchAtlassian,
};

export function fetchCareerSite(site: CareerSite, titleOk: TitleFilter): Promise<SiteResult> {
  return FETCHERS[site.type](site, titleOk);
}

export type { SiteResult, TitleFilter } from "./shared";
