import { beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.fn();
const reportError = vi.fn();

vi.mock("@google/genai", async (original) => ({
  ...(await original<typeof import("@google/genai")>()),
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
vi.mock("@/lib/server/reportError", () => ({ reportError }));

const { ApiError } = await import("@google/genai");
const { analyzeWithGemini, isSchemaRefusal } = await import("@/lib/ai/gemini");
const { mockAnalysis } = await import("@/lib/ai/mock");

const input = { image: "AAAA", mediaType: "image/jpeg" as const, mode: "auto" as const, locale: "fr" as const };
const answer = { text: JSON.stringify(mockAnalysis("food", "fr")), candidates: [{ finishReason: "STOP" }], modelVersion: "fallback" };
const fail = (status: number, message: string) => Promise.reject(new ApiError({ status, message }));

beforeEach(() => {
  generateContent.mockReset();
  reportError.mockReset();
});

describe("Gemini's fall back to the next model", () => {
  it("tells a 400 about the schema from any other 400", () => {
    expect(isSchemaRefusal(new ApiError({ status: 400, message: "The specified schema produces a constraint that has too many states for serving." }))).toBe(true);
    expect(isSchemaRefusal(new ApiError({ status: 400, message: "Invalid JSON schema: unsupported keyword" }))).toBe(true);
    expect(isSchemaRefusal(new ApiError({ status: 400, message: "Unable to process input image." }))).toBe(false);
    expect(isSchemaRefusal(new ApiError({ status: 503, message: "schema constraint" }))).toBe(false);
    expect(isSchemaRefusal(new Error("schema"))).toBe(false);
  });

  it("moves on to the next model when the schema is refused, and reports it", async () => {
    generateContent.mockImplementationOnce(() => fail(400, "The specified schema produces a constraint that has too many states for serving.")).mockImplementationOnce(() => Promise.resolve(answer));
    const result = await analyzeWithGemini(input);
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(result.model).toBe("fallback");
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError.mock.calls[0][1]).toEqual({ route: "gemini", kind: "schema_refused" });
  });

  it("fails at once on any other 400, without a second model", async () => {
    generateContent.mockImplementation(() => fail(400, "Unable to process input image."));
    await expect(analyzeWithGemini(input)).rejects.toBeDefined();
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("still moves on after a 503, as before", async () => {
    generateContent.mockImplementationOnce(() => fail(503, "This model is currently experiencing high demand.")).mockImplementationOnce(() => Promise.resolve(answer));
    const result = await analyzeWithGemini(input);
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(result.model).toBe("fallback");
    expect(reportError).not.toHaveBeenCalled();
  });
});
