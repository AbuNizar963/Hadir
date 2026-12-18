import assert from "node:assert/strict";
import { test } from "node:test";
import { handleAI } from "../../src/ai";

function aiRequest(provider?: string): Request {
  return new Request("https://hadir.local/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      role: "manager",
      question: "كم عدد الموظفين؟",
      data: { employees: [], attendance: [], attendanceFacts: [] },
      ...(provider ? { provider } : {}),
    }),
  });
}

test("Workers AI remains the default even when the Gemini secret exists", async () => {
  const originalFetch = globalThis.fetch;
  let workersCalls = 0;
  let geminiCalls = 0;
  globalThis.fetch = (async () => {
    geminiCalls += 1;
    throw new Error("Gemini must not be contacted by default");
  }) as typeof fetch;

  try {
    const response = await handleAI(aiRequest(), {
      GEMINI_API_KEY: "test-secret",
      AI: {
        async run() {
          workersCalls += 1;
          return { response: "تم التحليل عبر Workers AI" };
        },
      },
    });
    const body = (await response.json()) as {
      ok: boolean;
      provider: string;
      text: string;
    };

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.provider, "cloudflare-workers-ai");
    assert.equal(workersCalls, 1);
    assert.equal(geminiCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini is called only when its provider is explicitly selected", async () => {
  const originalFetch = globalThis.fetch;
  let workersCalls = 0;
  let geminiCalls = 0;
  globalThis.fetch = (async (input) => {
    geminiCalls += 1;
    assert.match(String(input), /^https:\/\/generativelanguage\.googleapis\.com(?:\/|$)/);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: "تم التحليل عبر Gemini" }] } }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const response = await handleAI(aiRequest("google-gemini"), {
      GEMINI_API_KEY: "test-secret",
      AI: {
        async run() {
          workersCalls += 1;
          return { response: "يجب ألا يعمل المزود الافتراضي هنا" };
        },
      },
    });
    const body = (await response.json()) as {
      ok: boolean;
      provider: string;
      text: string;
    };

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.provider, "google-gemini");
    assert.equal(body.text, "تم التحليل عبر Gemini");
    assert.equal(geminiCalls, 1);
    assert.equal(workersCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("explicit Gemini failure does not silently send the same context to Workers AI", async () => {
  const originalFetch = globalThis.fetch;
  let workersCalls = 0;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: "unavailable" } }), {
      status: 503,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;

  try {
    const response = await handleAI(aiRequest("google-gemini"), {
      GEMINI_API_KEY: "test-secret",
      AI: {
        async run() {
          workersCalls += 1;
          return { response: "لا ينبغي استخدام المزود الآخر تلقائيًا" };
        },
      },
    });

    assert.equal(response.status, 503);
    assert.equal(workersCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
