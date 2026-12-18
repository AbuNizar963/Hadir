import { requestWithBodyLimit } from "./request-body-limit.js";

const MAX_AI_REQUEST_BYTES = 16 * 1024;
const MAX_AI_QUESTION_LENGTH = 1000;

export type AIQuestionResult =
  | { ok: true; question: string }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Validate and bound the user's AI request before loading any employee,
 * attendance, or organization context from D1.
 */
export async function readAIQuestion(
  request: Request,
): Promise<AIQuestionResult> {
  const boundedRequest = await requestWithBodyLimit(
    request,
    MAX_AI_REQUEST_BYTES,
  );

  if (!boundedRequest) {
    return {
      ok: false,
      status: 413,
      error: "حجم طلب المساعد يتجاوز الحد المسموح.",
    };
  }

  const body = (await boundedRequest.json().catch(() => null)) as
    | { question?: unknown }
    | null;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      status: 400,
      error: "بيانات السؤال غير صالحة.",
    };
  }

  const question =
    typeof body.question === "string" ? body.question.trim() : "";

  if (!question) {
    return {
      ok: false,
      status: 400,
      error: "السؤال فارغ",
    };
  }

  return {
    ok: true,
    question: question.slice(0, MAX_AI_QUESTION_LENGTH),
  };
}
