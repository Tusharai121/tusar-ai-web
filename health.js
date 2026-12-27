import { isGeminiConfigured } from "../lib/gemini.mjs";

export default function handler(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    ok: true,
    service: "TUSAR AI",
    geminiConfigured: isGeminiConfigured(),
  });
}
