import YAML from "yaml";
import { prisma } from "@/lib/db";
import { SETTINGS } from "@/lib/settings";
import { SettingsEditor } from "../forms";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const rows = await prisma.setting.findMany({ where: { key: { in: [SETTINGS.profile.key, SETTINGS.resume.key] } } });
  const yamlFor = (key: string) => {
    const row = rows.find((r) => r.key === key);
    return row ? YAML.stringify(row.value, { lineWidth: 0 }) : "";
  };

  return (
    <main className="space-y-8">
      <p className="text-sm text-slate-400">
        Edited as YAML and validated on save. Templates and field docs: <code>config/profile.example.yaml</code>,{" "}
        <code>config/resume/master.example.yaml</code>.
      </p>
      <SettingsEditor name="profile" title="Profile & form answers" initialYaml={yamlFor(SETTINGS.profile.key)} />
      <SettingsEditor name="resume" title="Master resume (experience bank)" initialYaml={yamlFor(SETTINGS.resume.key)} />
    </main>
  );
}
