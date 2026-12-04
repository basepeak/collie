import { describe, expect, test } from "bun:test";

import { coerceSttFile, DEFAULT_STT_MODEL, resolveSttSettings, sttEnvSettings, type OpenAiSttSettings } from "./config.ts";
import { createOpenAiSttProvider, detectedLanguage, type FetchFn } from "./openai.ts";
import type { SttAudio } from "./provider.ts";

// THE LANGUAGES THE OPERATOR SPEAKS (fork): `language: "de,en"`. A clip is transcribed with auto-detect; one that
// comes back in a language off the list, or with none named, is transcribed again in the first language.

const AUDIO: SttAudio = { audio: new Uint8Array([1, 2, 3]), mimeType: "audio/webm;codecs=opus", filename: "recording.webm" };
const SETTINGS: OpenAiSttSettings = { provider: "openai-compatible", baseUrl: "http://127.0.0.1:9000/v1", model: DEFAULT_STT_MODEL };

function resolve(language: string) {
  const lines: string[] = [];
  const settings = resolveSttSettings(coerceSttFile({ baseUrl: "http://127.0.0.1:9000/v1", language }), sttEnvSettings({}), (line) => void lines.push(line));
  // SAFETY: a base URL in the file resolves to the openai-compatible provider, the only one with these fields.
  return { settings: settings as OpenAiSttSettings | null, lines };
}

describe("a language list in the settings", () => {
  test("is read as the codes, narrowed and lower-cased, without repeats", () => {
    const { settings } = resolve("de, EN-gb,de");
    expect(settings?.languages).toEqual(["de", "en"]);
    expect(settings?.language).toBe("de,en");
  });

  test("one code stays the single language, as before", () => {
    const { settings } = resolve("de");
    expect(settings?.language).toBe("de");
    expect(settings?.languages).toBeUndefined();
  });

  test("a list with an entry that is no code turns speech off, with a warning", () => {
    const { settings, lines } = resolve("de,german");
    expect(settings).toBeNull();
    expect(lines.join("\n")).toContain("de,german");
  });
});

function answers(...bodies: object[]) {
  const sent: FormData[] = [];
  const fetchFn: FetchFn = async (_url, init) => {
    // SAFETY: the provider always posts a FormData.
    sent.push(init.body as FormData);
    return Response.json(bodies[sent.length - 1] ?? {});
  };
  return { fetchFn, sent };
}

describe("transcribing with a language list", () => {
  const listed: OpenAiSttSettings = { ...SETTINGS, language: "de,en", languages: ["de", "en"] };

  test("a clip detected in a listed language is one call, with verbose_json and no language", async () => {
    const { fetchFn, sent } = answers({ text: "check the logs", language: "english" });
    const got = await createOpenAiSttProvider(listed, { fetch: fetchFn }).transcribe(AUDIO);
    expect(got.text).toBe("check the logs");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.get("response_format")).toBe("verbose_json");
    expect(sent[0]!.has("language")).toBe(false);
  });

  test("a clip detected off the list is transcribed again in the first language", async () => {
    const { fetchFn, sent } = answers({ text: "Je triage ma inbox", language: "fr" }, { text: "Ich triage meine Inbox" });
    const got = await createOpenAiSttProvider(listed, { fetch: fetchFn }).transcribe(AUDIO);
    expect(got.text).toBe("Ich triage meine Inbox");
    expect(sent).toHaveLength(2);
    expect(sent[1]!.get("language")).toBe("de");
    expect(sent[1]!.get("response_format")).toBe("json");
  });

  test("an answer that names no language is transcribed again in the first language", async () => {
    const { fetchFn, sent } = answers({ text: "?" }, { text: "Hallo" });
    expect((await createOpenAiSttProvider(listed, { fetch: fetchFn }).transcribe(AUDIO)).text).toBe("Hallo");
    expect(sent).toHaveLength(2);
  });
});

describe("detectedLanguage", () => {
  test("reads a code or a name, and nothing else", () => {
    expect(detectedLanguage(JSON.stringify({ language: "de" }))).toBe("de");
    expect(detectedLanguage(JSON.stringify({ language: "en-US" }))).toBe("en");
    expect(detectedLanguage(JSON.stringify({ language: "German" }))).toBe("de");
    expect(detectedLanguage(JSON.stringify({ language: "klingon" }))).toBeNull();
    expect(detectedLanguage(JSON.stringify({ text: "x" }))).toBeNull();
    expect(detectedLanguage("not json")).toBeNull();
  });
});
