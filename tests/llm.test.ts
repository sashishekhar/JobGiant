import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callError, ClaudeAuthError, ClaudeCallError, ClaudeQuotaError } from "@/llm/claude";

describe("Claude errors", () => {
  it("recognizes a revoked or invalid login", () => {
    assert.ok(callError("Failed to authenticate: OAuth token revoked. Please log in again or contact your administrator.") instanceof ClaudeAuthError);
    assert.ok(callError("Failed to authenticate. API Error: 401 OAuth access token is invalid.") instanceof ClaudeAuthError);
  });
  it("still treats a login failure as a failed call where callers expect one", () =>
    assert.ok(callError("Failed to authenticate: OAuth token revoked.") instanceof ClaudeCallError));
  it("keeps usage limits separate (work waits for the next run)", () =>
    assert.ok(callError("Claude AI usage limit reached, resets at 5pm") instanceof ClaudeQuotaError));
  it("anything else is an ordinary failed call", () => {
    const e = callError("claude -p timed out after 300s");
    assert.ok(e instanceof ClaudeCallError && !(e instanceof ClaudeAuthError));
  });
});
