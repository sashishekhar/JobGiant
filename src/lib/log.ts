// Tiny logger: timestamps + a scope, so the nightly log reads as a story.
type Level = "info" | "warn" | "error";

function write(level: Level, scope: string, msg: string) {
  const ts = new Date().toISOString().replace("T", " ").slice(0, 19);
  const line = `${ts} ${level.toUpperCase().padEnd(5)} [${scope}] ${msg}`;
  (level === "error" ? console.error : console.log)(line);
}

export function logger(scope: string) {
  return {
    info: (msg: string) => write("info", scope, msg),
    warn: (msg: string) => write("warn", scope, msg),
    error: (msg: string) => write("error", scope, msg),
  };
}
