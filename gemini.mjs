const BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const PRIMARY_MODEL = "gemini-3.5-flash-lite";
const PRIMARY_THINKING_LEVEL = "MINIMAL";
const FALLBACK_MODEL = "gemini-3.8-flash";
const FALLBACK_THINKING_LEVEL = "LOW";
const MAX_HISTORY_MESSAGES = 20;
const MAX_PROMPT_LENGTH = 8000;
const MAX_MESSAGE_LENGTH = 12000;

export function getApiKey() {
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key || key === "your_gemini_api_key_here" || key === "MY_GEMINI_API_KEY") {
    return "";
  }
  return key;
}

export function isGeminiConfigured() {
  return getApiKey().length > 0;
}

export function validateChatPayload(body) {
  if (!body || typeof body !== "object") {
    return { valid: false, error: "Invalid request payload." };
  }
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) {
    return { valid: false, error: "Message cannot be empty." };
  }
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return {
      valid: false,
      error: `Message is too long (max ${MAX_PROMPT_LENGTH} characters).`,
    };
  }

  const rawLang = typeof body.preferredLanguage === "string" ? body.preferredLanguage : "auto";
  const preferredLanguage = ["auto", "bn", "en"].includes(rawLang) ? rawLang : "auto";

  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history = rawHistory
    .slice(-MAX_HISTORY_MESSAGES)
    .filter((item) => item && typeof item === "object" && !item.isDemo)
    .map((item) => ({
      role: item.role === "assistant" || item.role === "model" ? "model" : "user",
      content:
        typeof item.content === "string" ? item.content.trim().slice(0, MAX_MESSAGE_LENGTH) : "",
    }))
    .filter((item) => item.content.length > 0);

  return { valid: true, prompt, preferredLanguage, history };
}

export function buildGeminiRequestBody({ prompt, history, preferredLanguage, thinkingLevel }) {
  let languageInstruction =
    "Detect the user's language automatically: reply in natural Bengali (বাংলা) if the user writes in Bengali or Banglish, and in English if they write in English.";
  if (preferredLanguage === "bn") {
    languageInstruction =
      "Always reply in natural, clear, polite Bengali (বাংলা) unless the user asks for code or English translation.";
  } else if (preferredLanguage === "en") {
    languageInstruction =
      "Always reply in clear, concise English unless the user explicitly asks for Bengali.";
  }

  const systemText = [
    "You are TUSAR AI, a helpful, friendly, and fast bilingual AI assistant for Bengali and English users.",
    languageInstruction,
    "Format answers cleanly using short paragraphs, bullet points (`- item`), bold emphasis (`**text**`), and fenced code blocks (```lang) when helpful.",
  ].join("\n");

  // Strictly alternate user/model turns so prior failed messages never trigger HTTP 400
  const normalized = [];
  for (const msg of history) {
    if (normalized.length === 0 && msg.role !== "user") continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === msg.role) {
      prev.text = `${prev.text}\n\n${msg.content}`;
    } else {
      normalized.push({ role: msg.role, text: msg.content });
    }
  }
  if (normalized.length > 0 && normalized[normalized.length - 1].role === "user") {
    normalized.pop();
  }

  const contents = normalized.map((turn) => ({
    role: turn.role,
    parts: [{ text: turn.text }],
  }));
  contents.push({ role: "user", parts: [{ text: prompt }] });

  return {
    systemInstruction: { parts: [{ text: systemText }] },
    contents,
    generationConfig: {
      temperature: 0.7,
      thinkingConfig: { thinkingLevel },
    },
  };
}

function parseCandidatePayload(json) {
  const blockReason = json?.promptFeedback?.blockReason || null;
  const candidate = json?.candidates?.[0];
  const finishReason = candidate?.finishReason || "";
  const parts = candidate?.content?.parts || [];
  let text = "";
  for (const part of parts) {
    if (part?.thought) continue;
    if (typeof part?.text === "string" && part.text.length > 0) {
      text += part.text;
    }
  }
  const effectiveBlock =
    blockReason ||
    (["SAFETY", "RECITATION", "PROHIBITED_CONTENT"].includes(finishReason) ? finishReason : null);
  return { text, blockReason: effectiveBlock };
}

function mapHttpError(status, rawText) {
  let serverMessage = "";
  try {
    serverMessage = JSON.parse(rawText)?.error?.message || "";
  } catch {
    serverMessage = "";
  }
  if (status === 400) {
    const msg = serverMessage.toLowerCase().includes("api key")
      ? "Invalid server GEMINI_API_KEY configuration."
      : serverMessage || "Invalid request sent to Gemini API.";
    return { status: 400, transient: false, message: msg };
  }
  if (status === 401 || status === 403) {
    return {
      status,
      transient: false,
      message: "Unauthorized Gemini API key on server. Check GEMINI_API_KEY environment variable.",
    };
  }
  if (status === 404) {
    return { status, transient: true, message: "Selected Gemini model unavailable." };
  }
  if (status === 429) {
    return {
      status,
      transient: true,
      message: "Free-tier rate limit reached. Please wait a few seconds and retry.",
    };
  }
  if (status === 500 || status === 503 || status === 504) {
    return {
      status,
      transient: true,
      message: "Gemini servers are temporarily busy. Please try again in a moment.",
    };
  }
  return { status, transient: false, message: serverMessage || `Gemini API error (${status}).` };
}

async function streamFromModel({ apiKey, model, payload, onDelta, signal }) {
  const url = `${BASE_URL}/${model}:streamGenerateContent?alt=sse`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 28_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const rawErr = await response.text().catch(() => "");
      throw mapHttpError(response.status, rawErr);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw { status: 502, transient: true, message: "Empty response stream from Gemini API." };
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let eventLines = [];
    let fullText = "";
    let blockReason = null;

    const flushEvent = () => {
      if (eventLines.length === 0) return;
      const joined = eventLines.join("\n").trim();
      eventLines = [];
      if (!joined || joined === "[DONE]") return;
      try {
        const parsed = parseCandidatePayload(JSON.parse(joined));
        if (parsed.blockReason) blockReason = parsed.blockReason;
        if (parsed.text) {
          fullText += parsed.text;
          onDelta(parsed.text);
        }
      } catch {
        // Ignore malformed SSE keepalive/partial event
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          flushEvent();
        } else if (line.startsWith("data:")) {
          eventLines.push(line.slice(5).trim());
        }
      }
    }
    if (buffer.startsWith("data:")) {
      eventLines.push(buffer.slice(5).trim());
    }
    flushEvent();

    if (!fullText.trim()) {
      throw {
        status: blockReason ? 400 : 502,
        transient: !blockReason,
        message: blockReason
          ? `Response was blocked by safety filters (${blockReason}). Try rephrasing.`
          : "Gemini returned an empty response. Please retry.",
      };
    }
    return fullText;
  } catch (err) {
    if (err && typeof err === "object" && "transient" in err) throw err;
    if (err?.name === "AbortError") {
      throw {
        status: 504,
        transient: !signal?.aborted,
        message: "The request timed out while waiting for Gemini AI. Please retry.",
      };
    }
    throw {
      status: 502,
      transient: true,
      message: "Network error reaching Gemini API. Please retry.",
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

async function fetchUnaryFromModel({ apiKey, model, payload, signal }) {
  const url = `${BASE_URL}/${model}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener("abort", onParentAbort, { once: true });

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const raw = await response.text();
    if (!response.ok) {
      throw mapHttpError(response.status, raw);
    }
    const parsed = parseCandidatePayload(JSON.parse(raw));
    if (!parsed.text.trim()) {
      throw {
        status: parsed.blockReason ? 400 : 502,
        transient: !parsed.blockReason,
        message: parsed.blockReason
          ? `Response was blocked by safety filters (${parsed.blockReason}). Try rephrasing.`
          : "Gemini returned an empty response. Please retry.",
      };
    }
    return parsed.text;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onParentAbort);
  }
}

/**
 * Streams Gemini reply as SSE events to an HTTP response object (`res`).
 */
export async function handleChatStream({ validated, res, signal }) {
  const apiKey = getApiKey();
  if (!apiKey) {
    res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        error:
          "Server GEMINI_API_KEY is not configured yet. Add your free key in your host's environment variables.",
        code: "MISSING_API_KEY",
      })
    );
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });

  const sendEvent = (eventName, payload) => {
    if (res.writableEnded) return;
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  let emittedAny = false;
  const onDelta = (delta) => {
    emittedAny = true;
    sendEvent("chunk", { delta });
  };

  const primaryPayload = buildGeminiRequestBody({
    prompt: validated.prompt,
    history: validated.history,
    preferredLanguage: validated.preferredLanguage,
    thinkingLevel: PRIMARY_THINKING_LEVEL,
  });

  try {
    // 1. Primary: fast streaming SSE on gemini-3.5-flash-lite
    try {
      await streamFromModel({
        apiKey,
        model: PRIMARY_MODEL,
        payload: primaryPayload,
        onDelta,
        signal,
      });
      sendEvent("done", { model: PRIMARY_MODEL });
      res.end();
      return;
    } catch (err) {
      if (!err?.transient || emittedAny || signal?.aborted) throw err;
    }

    // 2. Fallback: non-streaming generateContent on gemini-3.5-flash-lite
    try {
      const text = await fetchUnaryFromModel({
        apiKey,
        model: PRIMARY_MODEL,
        payload: primaryPayload,
        signal,
      });
      onDelta(text);
      sendEvent("done", { model: PRIMARY_MODEL });
      res.end();
      return;
    } catch (err) {
      if (!err?.transient || signal?.aborted) throw err;
    }

    // 3. Final failover: gemini-3.8-flash streaming SSE
    const fallbackPayload = buildGeminiRequestBody({
      prompt: validated.prompt,
      history: validated.history,
      preferredLanguage: validated.preferredLanguage,
      thinkingLevel: FALLBACK_THINKING_LEVEL,
    });
    await streamFromModel({
      apiKey,
      model: FALLBACK_MODEL,
      payload: fallbackPayload,
      onDelta,
      signal,
    });
    sendEvent("done", { model: FALLBACK_MODEL });
    res.end();
  } catch (err) {
    if (signal?.aborted) {
      res.end();
      return;
    }
    sendEvent("error", {
      message: err?.message || "Could not reach Gemini AI. Please try again.",
    });
    res.end();
  }
}
