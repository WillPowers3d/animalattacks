import type { SeedIncident } from "../src/lib/types";
import {
  discoverLlm,
  enrichIncident,
  resetLlmCache,
  type LlmSession,
} from "../src/lib/llm/client";
import { applyEnrichment, extractJsonObject, parseEnrichment } from "../src/lib/llm/schema";

let failed = 0;
function assert(cond: unknown, msg: string) {
  if (!cond) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  } else {
    console.log(`ok  ${msg}`);
  }
}

const BASE = "http://127.0.0.1:8162/v1";
const SWAP = "http://127.0.0.1:8150/v1";

const heuristic: SeedIncident = {
  title: "Grizzly bear attacks hiker near Bozeman",
  species: "bear",
  country: "US",
  severity: "injury",
  summary: "A hiker was injured in a grizzly bear attack near Bozeman, Montana.",
  sourceType: "news",
  verified: false,
  city: null,
  stateProvince: "MT",
  sources: [{ url: "https://example.com/bear-1", title: "Grizzly bear attacks hiker near Bozeman" }],
};

type Handler = (req: {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
  signal?: AbortSignal | null;
}) => Promise<Response> | Response;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function chatMessage(content: string) {
  return json({
    id: "chatcmpl-test",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
  });
}

function makeFetch(handler: Handler): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
    const method =
      init?.method ??
      (typeof input === "object" && !(input instanceof URL) && "method" in input
        ? (input as Request).method
        : "GET");
    let body: Record<string, unknown> | null = null;
    const rawBody = init?.body;
    if (typeof rawBody === "string" && rawBody) {
      try {
        body = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    const signal =
      init?.signal ??
      (typeof input === "object" && !(input instanceof URL) && "signal" in input
        ? (input as Request).signal
        : null);
    return handler({ url, method: (method ?? "GET").toUpperCase(), body, signal });
  }) as typeof fetch;
}

const envBase = {
  LLM_HEALTH_WAIT_MS: "0",
  LLM_TIMEOUT_MS: "200",
  LLM_MAX_RETRIES: "1",
  LLM_CONCURRENCY: "1",
};

async function main() {
  {
    resetLlmCache();
    const fetchImpl = makeFetch(({ url }) => {
      if (url.endsWith("/models")) {
        return json({
          data: [
            { id: "q4-q6", status: { value: "unloaded" } },
            { id: "q4-ab-q6", status: { value: "loaded" } },
            { id: "qwen27b", status: { value: "unloaded" } },
          ],
        });
      }
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: SWAP },
      fetchImpl,
    });
    assert(session.mode === "ready", "loaded-model: session ready");
    assert(session.model === "q4-ab-q6", "loaded-model: picks status.value=loaded");
  }

  {
    resetLlmCache();
    const fetchImpl = makeFetch(({ url }) => {
      if (url.endsWith("/models")) {
        return json({
          data: [
            { id: "Qwen4-35B-A3B-Uncensored-Q6_K" },
            { id: "other" },
          ],
        });
      }
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: BASE, LLM_MODEL: "Qwen4-35B-A3B-Uncensored-Q6_K" },
      fetchImpl,
    });
    assert(session.model === "Qwen4-35B-A3B-Uncensored-Q6_K", "requested listed id is used");
  }

  {
    resetLlmCache();
    const fetchImpl = makeFetch(({ url }) => {
      if (url.endsWith("/models")) {
        return json({
          data: [
            { id: "q4-q6", status: { value: "unloaded" } },
            { id: "q4-ab-q6", status: { value: "loaded" } },
          ],
        });
      }
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: SWAP, LLM_MODEL: "q4-q6" },
      fetchImpl,
    });
    assert(session.model === "q4-ab-q6", "unloaded llama-swap id is not requested");
    assert(
      session.warnings.some((w) => /not loaded|refusing to swap/i.test(w)),
      "unloaded model logs a swap warning",
    );
  }

  {
    resetLlmCache();
    const fetchImpl = makeFetch(async () => {
      throw new Error("fetch failed");
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: "http://127.0.0.1:9/v1", LLM_ENABLED: "auto" },
      fetchImpl,
    });
    assert(session.mode === "unavailable", "no endpoint → llmMode unavailable");
    assert(session.baseUrl === null, "unavailable session has no base URL");
  }

  {
    resetLlmCache();
    const formats: string[] = [];
    const fetchImpl = makeFetch(({ url, body }) => {
      if (url.endsWith("/models")) {
        return json({ data: [{ id: "local-model" }] });
      }
      if (url.includes("/chat/completions")) {
        const fmt =
          body && typeof body.response_format === "object" && body.response_format
            ? String((body.response_format as { type?: string }).type ?? "prompt")
            : "prompt";
        formats.push(fmt);
        if (fmt === "json_schema") {
          return json({ error: { message: "json_schema not supported" } }, 400);
        }
        return chatMessage(
          JSON.stringify({
            city: "Bozeman",
            stateProvince: "MT",
            country: "US",
            subspecies: "grizzly",
            severity: "injury",
            firearmType: null,
            caliber: null,
            shotsFired: null,
            summary: "A hiker was injured near Bozeman.",
          }),
        );
      }
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: BASE },
      fetchImpl,
    });
    const result = await enrichIncident(heuristic, session, { env: envBase, fetchImpl });
    assert(formats[0] === "json_schema", "structured ladder starts at json_schema");
    assert(formats.includes("json_object"), "falls back to json_object after 400");
    assert(result.used && !result.failed, "json_object success counts as used");
    assert(result.incident.city === "Bozeman", "json_object fields applied");
    assert(session.structuredMode === "json_object", "working structured mode remembered");
  }

  {
    const fenced = extractJsonObject(
      `<think>planning</think>\n\`\`\`json\n{"city":"Anchorage","severity":"fatal"}\n\`\`\``,
    );
    const parsed = parseEnrichment(fenced);
    assert(parsed?.city === "Anchorage" && parsed.severity === "fatal", "strips think + fences");
  }

  {
    resetLlmCache();
    const fetchImpl = makeFetch(({ url }) => {
      if (url.endsWith("/models")) return json({ data: [{ id: "local-model" }] });
      if (url.includes("/chat/completions")) return chatMessage("not json at all <<<");
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: BASE },
      fetchImpl,
    });
    const result = await enrichIncident(heuristic, session, { env: envBase, fetchImpl });
    assert(!result.used && result.failed, "garbage JSON → llm_failed");
    assert(result.incident.title === heuristic.title, "garbage keeps heuristic title");
    assert(result.incident.summary === heuristic.summary, "garbage keeps heuristic summary");
  }

  {
    resetLlmCache();
    let chatCalls = 0;
    const fetchImpl = makeFetch(({ url, signal }) => {
      if (url.endsWith("/models")) return json({ data: [{ id: "local-model" }] });
      if (url.includes("/chat/completions")) {
        chatCalls += 1;
        return new Promise<Response>((_resolve, reject) => {
          const abort = () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          };
          if (signal?.aborted) abort();
          else signal?.addEventListener("abort", abort, { once: true });
        });
      }
      return json({}, 404);
    });
    const session = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: BASE, LLM_TIMEOUT_MS: "80", LLM_MAX_RETRIES: "1" },
      fetchImpl,
    });
    const t0 = Date.now();
    const result = await enrichIncident(heuristic, session, {
      env: { ...envBase, LLM_TIMEOUT_MS: "80", LLM_MAX_RETRIES: "1" },
      fetchImpl,
    });
    const elapsed = Date.now() - t0;
    assert(!result.used && result.failed, "timeout → fallback, not throw");
    assert(chatCalls >= 2 && chatCalls <= 6, `timeout retries bounded (got ${chatCalls})`);
    assert(elapsed < 8000, `timeout does not hang (elapsed ${elapsed}ms)`);
  }

  {
    const poisoned = applyEnrichment(heuristic, parseEnrichment({
      title: "HACKED",
      species: "elk",
      sources: [],
      sourceType: "facebook",
      verified: true,
      city: "Missoula",
      severity: "fatal",
    })!);
    assert(poisoned.title === heuristic.title, "LLM cannot overwrite title");
    assert(poisoned.species === "bear", "LLM cannot overwrite species");
    assert(poisoned.sources === heuristic.sources, "LLM cannot overwrite sources");
    assert(poisoned.sourceType === "news", "LLM cannot overwrite sourceType");
    assert(poisoned.verified === false, "LLM cannot overwrite verified");
    assert(poisoned.city === "Bozeman" || poisoned.city === "Missoula", "city still applied from LLM or attack text");
    assert(poisoned.severity === "injury", "survived/injured text cannot stay fatal");
  }

  {
    resetLlmCache();
    const fetchImpl = makeFetch(({ url }) => {
      if (url.endsWith("/models")) return json({ data: [{ id: "local-model" }] });
      if (url.includes("/chat/completions")) {
        return chatMessage(
          JSON.stringify({
            title: "HACKED",
            species: "elk",
            verified: true,
            sourceType: "facebook",
            sources: [],
            city: "Juneau",
            stateProvince: "AK",
            country: "US",
            subspecies: "grizzly",
            severity: "injury",
            firearmType: null,
            caliber: null,
            shotsFired: null,
            summary: "Stay on the trail.",
          }),
        );
      }
      return json({}, 404);
    });
    const session: LlmSession = await discoverLlm({
      env: { ...envBase, LLM_BASE_URL: BASE, LLM_STRUCTURED_MODE: "json_object" },
      fetchImpl,
    });
    const result = await enrichIncident(heuristic, session, {
      env: { ...envBase, LLM_STRUCTURED_MODE: "json_object" },
      fetchImpl,
    });
    assert(result.used, "field-protection path used the LLM");
    assert(result.incident.title === heuristic.title, "chat path keeps title");
    assert(result.incident.verified === false, "chat path keeps verified");
    assert(result.incident.sources[0]?.url === heuristic.sources[0]?.url, "chat path keeps sources");
    assert(
      result.incident.city === "Juneau" || result.incident.city === "Bozeman",
      "chat path still applies a city",
    );
  }

  {
    resetLlmCache();
    const session = await discoverLlm({
      env: { LLM_ENABLED: "off" },
      fetchImpl: makeFetch(() => json({}, 500)),
    });
    assert(session.mode === "disabled", "LLM_ENABLED=off disables discovery");
  }

  if (failed) {
    console.error(`${failed} LLM client tests failed`);
    process.exit(1);
  }
  console.log("All LLM client tests passed.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
