import assert from "node:assert/strict";
import { test } from "node:test";
import { readAIQuestion } from "../../src/ai-request";

function request(body: string): Request {
  return new Request("https://hadir.local/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

test("AI request rejects bodies larger than the bounded request budget", async () => {
  const result = await readAIQuestion(
    request(JSON.stringify({ question: "x".repeat(20 * 1024) })),
  );

  assert.deepEqual(result, {
    ok: false,
    status: 413,
    error: "حجم طلب المساعد يتجاوز الحد المسموح.",
  });
});

test("AI request rejects malformed JSON before context loading", async () => {
  const result = await readAIQuestion(request("{"));

  assert.deepEqual(result, {
    ok: false,
    status: 400,
    error: "بيانات السؤال غير صالحة.",
  });
});

test("AI request rejects missing and non-string questions", async () => {
  for (const body of [{}, { question: 42 }, { question: "   " }]) {
    const result = await readAIQuestion(request(JSON.stringify(body)));
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.status, 400);
  }
});

test("AI request trims and caps the question to the model prompt limit", async () => {
  const result = await readAIQuestion(
    request(JSON.stringify({ question: "  " + "س".repeat(1200) + "  " })),
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.question.length, 1000);
    assert.equal(result.question, "س".repeat(1000));
  }
});


test("AI request defaults to Cloudflare Workers AI when no provider is selected", async () => {
  const result = await readAIQuestion(
    request(JSON.stringify({ question: "كم عدد الموظفين؟" })),
  );

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.provider, "cloudflare-workers-ai");
});

test("AI request accepts Gemini only as an explicit provider selection", async () => {
  const result = await readAIQuestion(
    request(JSON.stringify({
      question: "كم عدد الموظفين؟",
      provider: "google-gemini",
    })),
  );

  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.provider, "google-gemini");
});

test("AI request rejects unknown provider values", async () => {
  const result = await readAIQuestion(
    request(JSON.stringify({
      question: "كم عدد الموظفين؟",
      provider: "automatic",
    })),
  );

  assert.deepEqual(result, {
    ok: false,
    status: 400,
    error: "مزود الذكاء الاصطناعي المحدد غير صالح.",
  });
});
