import { Badge } from "@/components/ui/badge";
import { JOB_STATUS, TIER_LABEL } from "./format";

/** Where / what kind / company tier badges for a job. */
export function JobBadges({
  job,
  showStatus = false,
}: {
  job: { locationTier: string | null; engagement: string | null; status: string; company: { payTier: string | null } };
  showStatus?: boolean;
}) {
  const status = showStatus ? JOB_STATUS[job.status] : undefined;
  return (
    <div className="flex flex-wrap gap-1.5">
      {status && <Badge tone={status.tone}>{status.label}</Badge>}
      {job.locationTier && (
        <Badge tone={job.locationTier === "X" ? "red" : "blue"} icon={job.locationTier === "A" ? "globe" : "pin"}>
          {TIER_LABEL[job.locationTier] ?? job.locationTier}
        </Badge>
      )}
      {job.engagement === "internship" && <Badge tone="violet">Internship</Badge>}
      {(job.engagement === "contractor" || job.engagement === "eor") && <Badge tone="amber">Contract</Badge>}
      {job.company.payTier && job.company.payTier !== "T3" && (
        <Badge tone="orange" icon="star">
          {job.company.payTier}
        </Badge>
      )}
    </div>
  );
}
