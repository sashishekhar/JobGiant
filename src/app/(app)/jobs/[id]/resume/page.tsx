import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import type { BulletDiff, TailorDiff } from "@/resume/validate";

export const dynamic = "force-dynamic";

type Diff = TailorDiff & { pages?: number; compaction?: number };

function Bullet({ b }: { b: BulletDiff }) {
  if (b.reverted) {
    return (
      <li className="rounded-lg bg-amber-950/40 p-2">
        <div className="text-sm">{b.original}</div>
        <div className="mt-1 text-[11px] text-amber-300">kept your original wording — the suggestion {b.reverted}</div>
      </li>
    );
  }
  if (b.original === b.tailored) return <li className="p-2 text-sm text-slate-300">{b.original}</li>;
  return (
    <li className="space-y-1 rounded-lg bg-slate-900 p-2">
      <div className="text-sm text-slate-500 line-through decoration-slate-600">{b.original}</div>
      <div className="text-sm text-emerald-200">{b.tailored}</div>
    </li>
  );
}

function Section({ title, bullets }: { title: string; bullets: BulletDiff[] }) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-medium text-slate-300">{title}</h3>
      <ul className="space-y-1">
        {bullets.map((b) => (
          <Bullet key={b.sourceId} b={b} />
        ))}
      </ul>
    </section>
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
  const changed = [...diff.experience, ...diff.projects].flatMap((s) => s.bullets).filter((b) => !b.reverted && b.original !== b.tailored).length;
  const reverted = [...diff.experience, ...diff.projects].flatMap((s) => s.bullets).filter((b) => b.reverted).length;

  return (
    <main className="space-y-5">
      <div>
        <Link href="/shortlist" className="text-xs text-slate-500 hover:text-slate-300">
          ← Shortlist
        </Link>
        <h1 className="mt-1 text-lg font-semibold leading-snug">{job.title}</h1>
        <div className="text-sm text-slate-400">{job.company.name}</div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-slate-800 p-3">
          <div className="text-lg font-semibold">
            {pct(resume.coverageBefore)} → <span className="text-emerald-400">{pct(resume.coverageAfter)}</span>
          </div>
          <div className="text-[11px] text-slate-500">job keywords covered</div>
        </div>
        <div className="rounded-xl border border-slate-800 p-3">
          <div className="text-lg font-semibold">{changed}</div>
          <div className="text-[11px] text-slate-500">lines reworded</div>
        </div>
        <div className="rounded-xl border border-slate-800 p-3">
          <div className="text-lg font-semibold text-amber-300">{reverted}</div>
          <div className="text-[11px] text-slate-500">suggestions rejected</div>
        </div>
      </div>

      <div className="flex gap-2">
        <a
          href={`/api/files?key=${encodeURIComponent(resume.pdfKey)}`}
          target="_blank"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium active:bg-blue-700"
        >
          Open PDF
        </a>
        <a href={job.applyUrl ?? job.url} target="_blank" className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800">
          Open job posting
        </a>
      </div>

      <section>
        <h3 className="mb-1 text-sm font-medium text-slate-300">Summary</h3>
        {diff.summary.reverted ? (
          <p className="rounded-lg bg-amber-950/40 p-2 text-sm">
            {diff.summary.original}
            <span className="mt-1 block text-[11px] text-amber-300">kept your original — the suggestion {diff.summary.reverted}</span>
          </p>
        ) : (
          <p className="rounded-lg bg-slate-900 p-2 text-sm text-emerald-200">{diff.summary.tailored}</p>
        )}
      </section>

      {diff.experience.map((e) => (
        <Section key={e.id} title={e.title} bullets={e.bullets} />
      ))}
      {diff.projects.map((p) => (
        <Section key={p.id} title={`Project · ${p.name}`} bullets={p.bullets} />
      ))}

      <section className="space-y-1 text-sm">
        <h3 className="font-medium text-slate-300">Skills (most relevant first)</h3>
        {diff.skills.map((g) => (
          <div key={g.label} className="text-slate-400">
            <span className="text-slate-300">{g.label}:</span> {g.items.join(", ")}
          </div>
        ))}
      </section>

      {diff.missingKeywords.length > 0 && (
        <p className="rounded-xl border border-slate-800 p-3 text-xs text-slate-400">
          The job also asks for <span className="text-slate-200">{diff.missingKeywords.join(", ")}</span> — not in your experience bank, so not
          added. If you genuinely have any of these, add them under Settings and the next tailoring can use them.
        </p>
      )}

      <p className="text-[11px] text-slate-600">
        {diff.pages ?? 1} page · fit level {diff.compaction ?? 0} · made {resume.createdAt.toISOString().slice(0, 10)}
      </p>
    </main>
  );
}
