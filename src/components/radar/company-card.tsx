import { ignoreCompanyAction } from "@/app/(app)/actions";
import { IST_DAY } from "@/components/jobs/format";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icons";
import type { Tone } from "@/components/ui/tone";
import type { Prisma } from "@/generated/prisma/client";

export const FETCHED_BOARDS = new Set(["greenhouse", "lever", "ashby"]);
const STAGE: Record<string, string> = { pre_seed: "Pre-seed", seed: "Seed", series_a: "Series A", series_b: "Series B", series_c_plus: "Series C+" };
export const RADAR_VIA: Record<string, string> = { funding: "Funding news", yc: "YC", hn: "Hacker News" };

export type RadarCompany = Prisma.CompanyGetPayload<{ include: { _count: { select: { jobs: true } } } }>;

function boardState(c: RadarCompany): { text: string; tone: Tone } {
  if (c.atsType) {
    return FETCHED_BOARDS.has(c.atsType)
      ? { text: `${c.atsType} · ${c._count.jobs} eligible job${c._count.jobs === 1 ? "" : "s"}`, tone: "green" }
      : { text: `jobs on ${c.atsType} (not fetched)`, tone: "slate" };
  }
  return c.radarCheckedAt ? { text: "no job board found", tone: "slate" } : { text: "not checked yet", tone: "slate" };
}

/** Score as a small ring (0–100). */
function ScoreRing({ score }: { score: number }) {
  const r = 16;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, score));
  const color = v >= 70 ? "var(--green-ink)" : v >= 40 ? "var(--blue-ink)" : "var(--ink-3)";
  return (
    <div className="relative size-11 shrink-0" title="Radar score">
      <svg viewBox="0 0 40 40" className="size-11 -rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--line)" strokeWidth="4" />
        <circle cx="20" cy="20" r={r} fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-xs font-extrabold tabular-nums">{Math.round(v)}</span>
    </div>
  );
}

export function CompanyCard({ c }: { c: RadarCompany }) {
  const board = boardState(c);
  return (
    <Card as="li" className="space-y-3">
      <div className="flex items-start gap-3">
        <Avatar name={c.name} />
        <div className="min-w-0 flex-1">
          <div className="font-bold">
            {c.website ? (
              <a href={c.website} target="_blank" className="hover:underline">
                {c.name}
              </a>
            ) : (
              c.name
            )}
          </div>
          {c.description && <p className="mt-0.5 line-clamp-2 text-sm text-ink-2">{c.description}</p>}
        </div>
        {c.radarScore !== null && <ScoreRing score={c.radarScore} />}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {c.fundingStage && (
          <Badge tone="violet" icon="zap">
            {STAGE[c.fundingStage] ?? c.fundingStage}
            {c.lastRoundUsdM ? ` · $${c.lastRoundUsdM}M` : ""}
            {c.lastRoundDate ? ` · ${IST_DAY.format(c.lastRoundDate)}` : ""}
          </Badge>
        )}
        {c.payTier && c.payTier !== "T3" && (
          <Badge tone="orange" icon="star">
            {c.payTier}
          </Badge>
        )}
        <Badge tone="slate">via {RADAR_VIA[c.discoveredVia ?? ""] ?? c.discoveredVia}</Badge>
        <Badge tone={board.tone} icon="briefcase">
          {board.text}
        </Badge>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {c.careersUrl && (
            <a href={c.careersUrl} target="_blank" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
              <Icon name="external" className="size-3.5" />
              Careers page
            </a>
          )}
          {c.hiringEmail && (
            <span className="inline-flex min-w-0 items-center gap-1 text-ink-2">
              <Icon name="mail" className="size-3.5" />
              <span className="truncate">{c.hiringEmail}</span>
            </span>
          )}
        </div>
        <form action={ignoreCompanyAction}>
          <input type="hidden" name="companyId" value={c.id} />
          <button className="inline-flex items-center gap-1 font-semibold text-ink-3 hover:text-red-ink">
            <Icon name="eyeOff" className="size-3.5" />
            Ignore
          </button>
        </form>
      </div>
    </Card>
  );
}
