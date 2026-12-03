import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { digestEmailBody } from "@/notify/email";

describe("digest email", () => {
  const lines = ['<b>JobGiant — nightly digest</b>', "", '• <a href="https://x.test/j/1">SDE I</a> — Hevo · fit 7', "   <i>no salary listed &amp; T2</i>"];
  it("keeps the links and line breaks in the HTML version", () => {
    const { html } = digestEmailBody(lines.join("\n"));
    assert.match(html, /<a href="https:\/\/x\.test\/j\/1">SDE I<\/a>/);
    assert.equal(html.split("<br>").length, lines.length);
    assert.match(html, /&nbsp;&nbsp;&nbsp;<i>/, "indents survive");
  });
  it("has a readable plain-text version with the link written out", () => {
    const { text } = digestEmailBody(lines.join("\n"));
    assert.match(text, /SDE I \(https:\/\/x\.test\/j\/1\) — Hevo/);
    assert.ok(!/<[a-z]/.test(text), "no tags left");
    assert.match(text, /no salary listed & T2/);
  });
});
