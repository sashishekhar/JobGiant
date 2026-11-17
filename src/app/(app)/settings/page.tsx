import YAML from "yaml";
import { signOut } from "@/auth";
import { buttonClass, Card, Icon, PageHeader } from "@/components/ui";
import { prisma } from "@/lib/db";
import { SETTINGS } from "@/lib/settings";
import { SettingsEditor } from "../forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const rows = await prisma.setting.findMany({ where: { key: { in: [SETTINGS.profile.key, SETTINGS.resume.key] } } });
  const yamlFor = (key: string) => {
    const row = rows.find((r) => r.key === key);
    return row ? YAML.stringify(row.value, { lineWidth: 0 }) : "";
  };

  return (
    <main className="space-y-5">
      <PageHeader
        title="Settings"
        subtitle={
          <>
            Edited as YAML and checked on save. Templates: <code className="rounded bg-surface-2 px-1 text-xs">config/profile.example.yaml</code>,{" "}
            <code className="rounded bg-surface-2 px-1 text-xs">config/resume/master.example.yaml</code>.
          </>
        }
      />
      <Card>
        <SettingsEditor name="profile" title="Profile & form answers" hint="Contact details, links and the answers forms ask for." initialYaml={yamlFor(SETTINGS.profile.key)} />
      </Card>
      <Card>
        <SettingsEditor name="resume" title="Master resume" hint="Your experience bank: tailoring only selects and rephrases from it." initialYaml={yamlFor(SETTINGS.resume.key)} />
      </Card>
      <form
        action={async () => {
          "use server";
          await signOut({ redirectTo: "/login" });
        }}
      >
        <button className={buttonClass("secondary", "lg", "w-full")}>
          <Icon name="logout" />
          Sign out
        </button>
      </form>
    </main>
  );
}
