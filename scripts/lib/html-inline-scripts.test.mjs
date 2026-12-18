import assert from "node:assert/strict";
import test from "node:test";

import { extractInlineScripts } from "./html-inline-scripts.mjs";

test("extracts non-empty inline script bodies", () => {
  assert.deepEqual(
    extractInlineScripts('<html><script>window.ready = true;</script></html>'),
    ["window.ready = true;"],
  );
});

test("ignores external scripts and recognizes src attributes case-insensitively", () => {
  const html = [
    '<script src="/assets/app.js"></script>',
    '<SCRIPT defer SRC = "/assets/vendor.js"></SCRIPT>',
    "<script>window.inline = true;</script>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["window.inline = true;"]);
});

test("does not mistake src text inside another attribute value for an attribute", () => {
  const html = '<script data-note="the word src is not an attribute">run();</script>';

  assert.deepEqual(extractInlineScripts(html), ["run();"]);
});

test("skips script-like text inside quoted attributes on other HTML tags", () => {
  const html = [
    '<div data-template="<script>fake()</script>">',
    "<script>real()</script>",
    "</div>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["real()"]);
});

test("skips script-like text inside quoted document declarations", () => {
  const html = [
    '<!DOCTYPE html PUBLIC "<script>notExecutable()</script>">',
    "<script>real()</script>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["real()"]);
});

test("skips HTML comments containing script examples", () => {
  const html = [
    "<!-- <script>commented()</script> -->",
    "<script>active()</script>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["active()"]);
});

test("recognizes the HTML comment close token with the parse-error variant", () => {
  const html = [
    "<!-- <script>commented()</script> --!>",
    "<script>active()</script>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["active()"]);
});

test("handles quoted greater-than characters in opening-tag attributes", () => {
  const html = '<script data-value="a > b">run();</script>';

  assert.deepEqual(extractInlineScripts(html), ["run();"]);
});

test("ignores script-like tag names and empty script bodies", () => {
  const html = [
    "<scripture>not a script</scripture>",
    "<script></script>",
    "<script>  </script>",
  ].join("");

  assert.deepEqual(extractInlineScripts(html), ["  "]);
});

test("handles the HTML parser's ignored self-closing flag on script tags", () => {
  assert.deepEqual(
    extractInlineScripts("<script/>still-inline()</script>"),
    ["still-inline()"],
  );
});

test("returns safely for incomplete comments and script elements", () => {
  assert.deepEqual(extractInlineScripts("<!-- unfinished <script>ignored()</script>"), []);
  assert.deepEqual(extractInlineScripts("<script data-value='unfinished>run()"), []);
  assert.deepEqual(extractInlineScripts("<script>unfinished()"), []);
});

test("preserves tag offsets when non-ASCII text precedes the script", () => {
  const html = "İstanbul مرحباً <SCRIPT>window.ready = true;</SCRIPT>";

  assert.deepEqual(extractInlineScripts(html), ["window.ready = true;"]);
});

test("does not close a script at a similarly named closing tag", () => {
  const html = '<script>const value = "</scriptx>";</script>';

  assert.deepEqual(extractInlineScripts(html), ['const value = "</scriptx>";']);
});

test("scans a large document containing many script elements", () => {
  const count = 5000;
  const html = Array.from(
    { length: count },
    (_, index) => `<script>window.value${index} = ${index};</script>`,
  ).join("");

  const scripts = extractInlineScripts(html);

  assert.equal(scripts.length, count);
  assert.equal(scripts[0], "window.value0 = 0;");
  assert.equal(scripts[count - 1], `window.value${count - 1} = ${count - 1};`);
});

test("continues scanning after a large HTML comment without treating examples as scripts", () => {
  const comment = `<!-- ${"<script>commented()</script>".repeat(2000)} -->`;
  const html = `${comment}<script>activeAfterComment()</script>`;

  assert.deepEqual(extractInlineScripts(html), ["activeAfterComment()"]);
});

test("handles many scripts separated by comments in source order", () => {
  const count = 2000;
  const html = Array.from(
    { length: count },
    (_, index) => `<!-- marker ${index} --><script>run(${index});</script>`,
  ).join("");

  const scripts = extractInlineScripts(html);

  assert.equal(scripts.length, count);
  assert.equal(scripts[0], "run(0);");
  assert.equal(scripts[count - 1], `run(${count - 1});`);
});
