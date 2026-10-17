/**
 * JobGiant sender: sends the Gmail drafts JobGiant has queued, one at a time,
 * on weekday mornings (IST), and never more than MAX_PER_DAY a day.
 *
 * JobGiant itself never sends mail. Each night it writes drafts and, only while
 * the auto-email switch in the app is on, labels the approved ones
 * "JobGiant/queued". This script picks those up.
 *
 * Setup (once):
 *  1. Go to https://script.google.com, signed in as the Gmail account JobGiant uses → New project.
 *  2. Replace the code with this file and save.
 *  3. Choose `setup` in the function menu → Run → allow access.
 * To stop it: run `teardown`, or turn auto-email off in the app (nothing stays queued).
 */

const QUEUED = "JobGiant/queued";
const SENT = "JobGiant/sent";
const MAX_PER_DAY = 15; // keep in step with caps.outreach_sends_per_day in config/filters.yaml
const WINDOW = ["10:00", "12:30"]; // IST, when people read email; schedule.outreach_window_ist
const TZ = "Asia/Kolkata";

function setup() {
  teardown();
  ScriptApp.newTrigger("sendNext").timeBased().everyMinutes(10).create();
  Logger.log("Installed: one queued draft every 10 minutes, weekdays %s–%s IST.", WINDOW[0], WINDOW[1]);
}

function teardown() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

function sendNext() {
  const now = new Date();
  const weekday = Number(Utilities.formatDate(now, TZ, "u")); // 1 = Monday … 7 = Sunday
  const time = Utilities.formatDate(now, TZ, "HH:mm");
  if (weekday > 5 || time < WINDOW[0] || time >= WINDOW[1]) return;

  const today = Utilities.formatDate(now, TZ, "yyyy-MM-dd");
  const props = PropertiesService.getScriptProperties();
  const sentToday = props.getProperty("day") === today ? Number(props.getProperty("count") || 0) : 0;
  if (sentToday >= MAX_PER_DAY) return;

  const queued = GmailApp.getUserLabelByName(QUEUED);
  if (!queued) return;
  const sent = GmailApp.getUserLabelByName(SENT) || GmailApp.createLabel(SENT);
  const me = Session.getActiveUser().getEmail().toLowerCase();

  for (const draft of GmailApp.getDrafts()) {
    const thread = draft.getMessage().getThread();
    if (!thread.getLabels().some((l) => l.getName() === QUEUED)) continue;

    // A follow-up waiting in a thread where they've already answered: don't send it.
    const answered = thread.getMessages().some((m) => !m.isDraft() && m.getFrom().toLowerCase().indexOf(me) === -1);
    if (answered) {
      thread.removeLabel(queued);
      continue;
    }

    draft.send();
    thread.removeLabel(queued);
    thread.addLabel(sent);
    props.setProperties({ day: today, count: String(sentToday + 1) });
    return; // one per run, so emails go out spread over the morning
  }
}
