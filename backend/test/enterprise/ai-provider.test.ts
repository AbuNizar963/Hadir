import assert from "node:assert/strict";
import { test } from "node:test";
import { handleAI, runGemini } from "../../src/ai";

function aiRequest(provider?: string, signal?: AbortSignal): Request {
  return new Request("https://hadir.local/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      role: "manager",
      question: "كم عدد الموظفين؟",
      data: { employees: [], attendance: [], attendanceFacts: [] },
      ...(provider ? { provider } : {}),
    }),
    ...(signal ? { signal } : {}),
  });
}

test("Workers AI remains the default even when the Gemini secret exists", async () => {
  const originalFetch = globalThis.fetch;
  let workersCalls = 0;
  let geminiCalls = 0;
  let rejectIfBusy = false;
  globalThis.fetch = (async () => {
    geminiCalls += 1;
    throw new Error("Gemini must not be contacted by default");
  }) as typeof fetch;

  try {
    const response = await handleAI(aiRequest(), {
      GEMINI_API_KEY: "test-secret",
      AI: {
        async run(_model, _input, options) {
          workersCalls += 1;
          rejectIfBusy = options?.rejectIfBusy === true;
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
    assert.equal(rejectIfBusy, true);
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

test("Gemini network failure on the primary model proceeds to the fallback", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) throw new Error("temporary network failure");
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: { parts: [{ text: "تم التحليل عبر النموذج الاحتياطي" }] },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const response = await handleAI(aiRequest("google-gemini"), {
      GEMINI_API_KEY: "test-secret",
    });
    const body = (await response.json()) as { ok: boolean; text: string };

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.text, "تم التحليل عبر النموذج الاحتياطي");
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini request deadline aborts the in-flight fetch and stops fallback", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let requestSignal: AbortSignal | undefined;
  globalThis.fetch = (async (_input, init) => {
    calls += 1;
    requestSignal = init?.signal as AbortSignal;
    return await new Promise<Response>((_resolve, reject) => {
      requestSignal!.addEventListener(
        "abort",
        () => reject(new Error("aborted")),
        { once: true },
      );
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      runGemini("bounded test prompt", "test-secret", { timeoutMs: 5 }),
      { name: "GeminiRequestTimeoutError" },
    );
    assert.equal(calls, 1);
    assert.equal(requestSignal?.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Gemini timeout is returned as 504 by the AI route", async (t) => {
  const originalFetch = globalThis.fetch;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let markFetchStarted!: () => void;
  const fetchStarted = new Promise<void>((resolve) => {
    markFetchStarted = resolve;
  });
  globalThis.fetch = (async (_input, init) => {
    markFetchStarted();
    const signal = init?.signal as AbortSignal;
    return await new Promise<Response>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), {
        once: true,
      });
    });
  }) as typeof fetch;

  try {
    const responsePromise = handleAI(aiRequest("google-gemini"), {
      GEMINI_API_KEY: "test-secret",
    });
    await fetchStarted;
    t.mock.timers.tick(15_000);
    const response = await responsePromise;

    assert.equal(response.status, 504);
  } finally {
    t.mock.timers.reset();
    globalThis.fetch = originalFetch;
  }
});

test("Gemini receives client cancellation and does not retry an aborted request", async () => {
  const originalFetch = globalThis.fetch;
  const clientController = new AbortController();
  let calls = 0;
  let requestSignal: AbortSignal | undefined;
  globalThis.fetch = (async (_input, init) => {
    calls += 1;
    requestSignal = init?.signal as AbortSignal;
    clientController.abort();
    return await new Promise<Response>((_resolve, reject) => {
      if (requestSignal!.aborted) reject(new Error("aborted"));
      else {
        requestSignal!.addEventListener(
          "abort",
          () => reject(new Error("aborted")),
          { once: true },
        );
      }
    });
  }) as typeof fetch;

  try {
    const response = await handleAI(
      aiRequest("google-gemini", clientController.signal),
      { GEMINI_API_KEY: "test-secret" },
    );

    assert.equal(response.status, 499);
    assert.equal(calls, 1);
    assert.equal(requestSignal?.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Workers AI deadline returns 504 for a binding call that never resolves", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  try {
    const responsePromise = handleAI(aiRequest("cloudflare-workers-ai"), {
      AI: {
        async run() {
          markStarted();
          return await new Promise<never>(() => undefined);
        },
      },
    });
    await started;
    t.mock.timers.tick(10_000);
    const response = await responsePromise;
    assert.equal(response.status, 504);
  } finally {
    t.mock.timers.reset();
  }
});

test("Workers AI request cancellation returns 499 without invoking another provider", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  let workersCalls = 0;
  let geminiCalls = 0;
  globalThis.fetch = (async () => {
    geminiCalls += 1;
    throw new Error("Gemini must not be used for a Workers AI request");
  }) as typeof fetch;
  try {
    const responsePromise = handleAI(
      aiRequest("cloudflare-workers-ai", controller.signal),
      {
        GEMINI_API_KEY: "test-secret",
        AI: {
          async run() {
            workersCalls += 1;
            markStarted();
            return await new Promise<never>(() => undefined);
          },
        },
      },
    );
    await started;
    controller.abort();
    const response = await responsePromise;
    assert.equal(response.status, 499);
    assert.equal(workersCalls, 1);
    assert.equal(geminiCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
