import { handleChatStream, validateChatPayload } from "../lib/gemini.mjs";

export const config = {
  runtime: "nodejs",
  maxDuration: 60,
};

export default async function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed. Use POST." });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      res.status(400).json({ error: "Malformed JSON body." });
      return;
    }
  }

  const validated = validateChatPayload(body);
  if (!validated.valid) {
    res.status(400).json({ error: validated.error });
    return;
  }

  const controller = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  await handleChatStream({ validated, res, signal: controller.signal });
}
