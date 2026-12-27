import assert from "node:assert/strict";
import test from "node:test";
import { createTusarServer } from "../server.mjs";
import { buildGeminiRequestBody, validateChatPayload } from "../lib/gemini.mjs";

async function withServer(fn) {
  const server = createTusarServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("validateChatPayload rejects empty or malformed input", () => {
  assert.equal(validateChatPayload(null).valid, false);
  assert.equal(validateChatPayload({ prompt: "   " }).valid, false);
  assert.equal(validateChatPayload({ prompt: "x".repeat(9000) }).valid, false);
  const ok = validateChatPayload({
    prompt: "আসসালামু আলাইকুম",
    preferredLanguage: "bn",
    history: [{ role: "user", content: "Hi" }],
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.preferredLanguage, "bn");
  assert.equal(ok.history.length, 1);
});

test("buildGeminiRequestBody enforces strict user/model turn alternation", () => {
  const body = buildGeminiRequestBody({
    prompt: "আমার নাম কী?",
    preferredLanguage: "auto",
    thinkingLevel: "MINIMAL",
    history: [
      { role: "model", content: "orphan model message" },
      { role: "user", content: "First" },
      { role: "user", content: "Second consecutive user" },
      { role: "model", content: "Answer" },
      { role: "user", content: "Duplicate trailing prompt" },
    ],
  });
  assert.equal(body.contents.length, 3);
  assert.equal(body.contents[0].role, "user");
  assert.match(body.contents[0].parts[0].text, /First\n\nSecond consecutive user/);
  assert.equal(body.contents[1].role, "model");
  assert.equal(body.contents[2].role, "user");
  assert.equal(body.contents[2].parts[0].text, "আমার নাম কী?");
});

test("HTTP server serves PWA assets safely and blocks secret/traversal paths", async () => {
  await withServer(async (baseUrl) => {
    const indexRes = await fetch(`${baseUrl}/`);
    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.match(html, /TUSAR AI/);
    assert.match(html, /আসসালামু আলাইকুম! আমি TUSAR AI।/);
    assert.equal(indexRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(indexRes.headers.get("x-frame-options"), "DENY");

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.name, "TUSAR AI");
    assert.equal(manifest.display, "standalone");

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);

    const appJsRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(appJsRes.status, 200);
    const appJs = await appJsRes.text();
    assert.doesNotMatch(appJs, /GEMINI_API_KEY|AIza|AQ\.A|firebase/i);

    const envRes = await fetch(`${baseUrl}/.env`);
    assert.ok([403, 404].includes(envRes.status));

    const travRes = await fetch(`${baseUrl}/%2e%2e/server.mjs`);
    assert.ok([400, 403, 404].includes(travRes.status));
  });
});

test("GET /api/health reports status without leaking secrets", async () => {
  await withServer(async (baseUrl) => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.equal(data.geminiConfigured, false);
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });
});

test("POST /api/chat validates body and returns 503 when key is missing", async () => {
  await withServer(async (baseUrl) => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const badRes = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "" }),
      });
      assert.equal(badRes.status, 400);

      const noKeyRes = await fetch(`${baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Hello" }),
      });
      assert.equal(noKeyRes.status, 503);
      const body = await noKeyRes.json();
      assert.equal(body.code, "MISSING_API_KEY");
    } finally {
      if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
    }
  });
});
