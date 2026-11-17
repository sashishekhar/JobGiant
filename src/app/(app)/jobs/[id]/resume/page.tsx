import { notFound } from "next/navigation";
import { IST_DAY } from "@/components/jobs/format";
import { buttonClass, Card, CardTitle, Chip, Icon, Notice, PageHeader } from "@/components/ui";
import { prisma } from "@/lib/db";
import type { BulletDiff, TailorDiff } from "@/resume/validate";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tailored resume" };

type Diff = TailorDiff & { pages?: number; compaction?: number };

function Bullet({ b }: { b: BulletDiff }) {
  if (b.reverted) {
    return (
      <li className="rounded-xl border border-amber-line bg-amber-soft p-3">
        <div className="text-sm">{b.original}</div>
        <div className="mt-1 flex items-center gap-1 text-xs font-medium text-amber-ink">
          <Icon name="alert" className="size-3.5" />
          Kept your original wording: the suggestion {b.reverted}
        </div>
      </li>
    );
  }
  if (b.original === b.tailored) return <li className="px-3 py-2 text-sm text-ink-2">{b.original}</li>;
  return (
    <li className="space-y-1 rounded-xl border border-green-line bg-green-soft/60 p-3">
      <div className="text-sm text-ink-3 line-through decoration-ink-3/50">{b.original}</div>
      <div className="text-sm font-medium text-green-ink">{b.tailored}</div>
    </li>
  );
}

const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

export default async function JobResumePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const job = await prisma.job.findUnique({
    where: { id },
    include: { company: { select: { name: true } }, resumes: { orderBy: { createdAt: "desc" }, take: 1 } },
  });
  const resume = job?.resumes[0];
  if (!job || !resume) notFound();
  const diff = resume.diff as unknown as Diff;
  const bullets = [...diff.experience, ...diff.projects].flatMap((s) => s.bullets);
  const changed = bullets.filter((b) => !b.reverted && b.original !== b.tailored).length;
  const reverted = bullets.filter((b) => b.reverted).length;
  const sections = [
    ...diff.experience.map((e) => ({ key: `e${e.id}`, title: e.title, bullets: e.bullets })),
    ...diff.projects.map((p) => ({ key: `p${p.id}`, title: `Project · ${p.name}`, bullets: p.bullets })),
  ];

  return (
    <main className="space-y-5">
      <PageHeader
        back={{ href: "/shortlist", label: "Shortlist" }}
        title={job.title}
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <Icon name="building" className="size-4" />
            {job.company.name}
          </span>
        }
      />

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-3xl border border-line bg-surface p-3 text-center shadow-card">
          <div className="text-lg font-extrabold text-green-ink tabular-nums">{pct(resume.coverageAfter)}</div>
          <div className="text-[11px] font-semibold text-ink-3">keywords covered</div>
          <div className="text-[11px] text-ink-3 tabular-nums">was {pct(resume.coverageBefore)}</div>
        </div>
        <div className="rounded-3xl border border-line bg-surface p-3 text-center shadow-card">
          <div className="text-lg font-extrabold tabular-nums">{changed}</div>
          <div className="text-[11px] font-semibold text-ink-3">lines reworded</div>
        </div>
        <div className="rounded-3xl border border-line bg-surface p-3 text-center shadow-card">
          <div className={`text-lg font-extrabold tabular-nums ${reverted ? "text-amber-ink" : ""}`}>{reverted}</div>
          <div className="text-[11px] font-semibold text-ink-3">suggestions rejected</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <a href={`/api/files?key=${encodeURIComponent(resume.pdfKey)}`} target="_blank" className={buttonClass("primary", "md")}>
          <Icon name="file" />
          Open PDF
        </a>
        <a href={job.applyUrl ?? job.url} target="_blank" className={buttonClass("secondary", "md")}>
          <Icon name="external" />
          Job posting
        </a>
      </div>

      <Card>
        <CardTitle>Summary</CardTitle>
        {diff.summary.reverted ? (
          <div className="rounded-xl border border-amber-line bg-amber-soft p-3 text-sm">
            {diff.summary.original}
            <span className="mt-1 block text-xs font-medium text-amber-ink">Kept your original: the suggestion {diff.summary.reverted}</span>
          </div>
        ) : (
          <p className="rounded-xl border border-green-line bg-green-soft/60 p-3 text-sm font-medium text-green-ink">{diff.summary.tailored}</p>
        )}
      </Card>

      {sections.map((s) => (
        <Card key={s.key}>
          <CardTitle>{s.title}</CardTitle>
          <ul className="space-y-2">
            {s.bullets.map((b) => (
              <Bullet key={b.sourceId} b={b} />
            ))}
          </ul>
        </Card>
      ))}

      <Card>
        <CardTitle hint="Most relevant first">Skills</CardTitle>
        <div className="space-y-3">
          {diff.skills.map((g) => (
            <div key={g.label}>
              <div className="mb-1.5 text-xs font-semibold text-ink-3">{g.label}</div>
              <div className="flex flex-wrap gap-1.5">
                {g.items.map((i) => (
                  <Chip key={i}>{i}</Chip>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {diff.missingKeywords.length > 0 && (
        <Notice tone="blue" title="Also asked for, not added">
          {diff.missingKeywords.join(", ")}: not in your experience bank. If you genuinely have any of these, add them under Settings and the next tailoring
          can use them.
        </Notice>
      )}

      <p className="text-center text-xs text-ink-3">
        {diff.pages ?? 1} page · fit level {diff.compaction ?? 0} · made {IST_DAY.format(resume.createdAt)}
      </p>
    </main>
  );
}
