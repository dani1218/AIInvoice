import express from "express";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const aiInvoiceRouter = express.Router();

const GEMINI_API_KEY = process.env.GEMINI_API_KEY?.trim() || "";
const GROQ_API_KEY = process.env.GROQ_API_KEY?.trim() || "";

if (!GEMINI_API_KEY && !GROQ_API_KEY) {
  console.warn("No GEMINI_API_KEY or GROQ_API_KEY found in .env");
}

const ai = GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null;

// Use only valid/current model names you want to try
const GEMINI_MODEL_CANDIDATES = [
  "gemini-3.5-flash-lite",
  "gemini-3.5-flash",
  "gemini-flash-latest",
];

const GROQ_MODEL_CANDIDATES = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
];

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const PROVIDER_TIMEOUT_MS = 30000;

function buildInvoicePrompt(promptText) {
  const invoiceTemplate = {
    invoiceNumber: `INV-${Math.floor(Math.random() * 9000) + 1000}`,
    issueDate: new Date().toISOString().slice(0, 10),
    dueDate: "",
    fromBusinessName: "",
    fromEmail: "",
    fromAddress: "",
    fromPhone: "",
    client: {
      name: "",
      email: "",
      address: "",
      phone: "",
    },
    items: [
      {
        id: "1",
        description: "",
        qty: 1,
        unitPrice: 0,
      },
    ],
    taxPercent: 0,
    notes: "",
  };

  return `
You are an invoice generation assistant.

Task:
- Analyze the user's input text.
- Produce a valid JSON object only.
- Do not return markdown.
- Do not return code fences.
- Do not return explanations.
- The JSON must include all fields from the schema below, even if empty.
- Dates must be in YYYY-MM-DD format.
- qty, unitPrice, and taxPercent must be numbers.

Schema:
${JSON.stringify(invoiceTemplate, null, 2)}

User input:
${promptText}

Return JSON only.
`;
}

function extractTextFromResponse(response) {
  if (!response) return null;

  if (typeof response.text === "string" && response.text.trim()) {
    return response.text.trim();
  }

  if (Array.isArray(response.candidates)) {
    for (const candidate of response.candidates) {
      const parts = candidate?.content?.parts;
      if (Array.isArray(parts)) {
        const joined = parts
          .map((p) => (typeof p?.text === "string" ? p.text : ""))
          .filter(Boolean)
          .join("\n")
          .trim();

        if (joined) return joined;
      }
    }
  }

  try {
    return JSON.stringify(response);
  } catch {
    return String(response);
  }
}

function classifyGeminiError(err) {
  const raw =
    err?.message ||
    err?.error?.message ||
    err?.response?.data?.error?.message ||
    JSON.stringify(err);

  const text = String(raw);

  if (
    text.includes("reported as leaked") ||
    text.includes("PERMISSION_DENIED")
  ) {
    return {
      type: "LEAKED_KEY",
      message:
        "Your Gemini API key was reported as leaked or is blocked. Create a new API key and replace the old one in .env.",
    };
  }

  if (
    text.includes("RESOURCE_EXHAUSTED") ||
    text.includes("quota") ||
    text.includes("429")
  ) {
    return {
      type: "QUOTA_EXCEEDED",
      message:
        "Gemini quota exceeded for this project/key. Check Google AI Studio quota and billing.",
    };
  }

  if (
    text.includes("NOT_FOUND") ||
    text.includes("not found for API version") ||
    text.includes("is not found")
  ) {
    return {
      type: "MODEL_NOT_FOUND",
      message: "The configured Gemini model name is invalid or unavailable.",
    };
  }

  if (text.includes("API key not valid") || text.includes("invalid API key")) {
    return {
      type: "INVALID_KEY",
      message: "Gemini API key is invalid.",
    };
  }

  return {
    type: "UNKNOWN",
    message: text,
  };
}

async function tryGenerateWithGemini(modelName, prompt) {
  if (!ai) {
    throw new Error("Gemini API key is not configured.");
  }

  const response = await ai.models.generateContent({
    model: modelName,
    contents: prompt,
  });

  const text = extractTextFromResponse(response);

  if (!text || !text.trim()) {
    throw new Error(`Empty text returned from model ${modelName}`);
  }

  return { text: text.trim(), modelName };
}

async function tryGenerateWithGroq(modelName, prompt) {
  if (!GROQ_API_KEY) {
    throw new Error("Groq API key is not configured.");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

  try {
    const res = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: modelName,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You are an invoice generation assistant. Return a single valid JSON object only, without markdown or explanations.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
      }),
      signal: controller.signal,
    });

    const payload = await res.json().catch(() => null);

    if (!res.ok) {
      const apiMsg =
        payload?.error?.message ||
        payload?.message ||
        `Groq HTTP ${res.status}`;
      throw new Error(apiMsg);
    }

    const text = payload?.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) {
      throw new Error(`Empty text returned from Groq model ${modelName}`);
    }

    return { text: text.trim(), modelName };
  } finally {
    clearTimeout(timeoutId);
  }
}

function classifyGroqError(err) {
  const text = String(err?.message || err || "Unknown Groq error");

  if (/invalid api key|unauthorized|401/i.test(text)) {
    return { type: "INVALID_KEY", message: "Groq API key is invalid." };
  }
  if (/rate limit|quota|429/i.test(text)) {
    return {
      type: "QUOTA_EXCEEDED",
      message: "Groq rate limit or quota exceeded.",
    };
  }
  if (/model.*not found|does not exist|decommissioned/i.test(text)) {
    return {
      type: "MODEL_NOT_FOUND",
      message: "The configured Groq model name is invalid or unavailable.",
    };
  }
  return { type: "UNKNOWN", message: text };
}

function parseInvoiceJson(rawText) {
  const jsonText = extractJsonObject(rawText);
  if (!jsonText) {
    throw new Error("AI returned malformed response: no JSON object found.");
  }
  return JSON.parse(jsonText);
}

function extractJsonObject(text) {
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  return text.slice(firstBrace, lastBrace + 1);
}

aiInvoiceRouter.post("/generate", async (req, res) => {
  try {
    if (!GEMINI_API_KEY && !GROQ_API_KEY) {
      return res.status(500).json({
        success: false,
        message:
          "Server configuration failed: neither GEMINI_API_KEY nor GROQ_API_KEY is configured.",
      });
    }

    const { prompt } = req.body || {};

    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({
        success: false,
        message: "Prompt text is required.",
      });
    }

    const fullPrompt = buildInvoicePrompt(String(prompt).trim());

    const providerErrors = {};

    // 1. Try Gemini first (if configured)
    if (ai) {
      for (const modelName of GEMINI_MODEL_CANDIDATES) {
        try {
          const result = await tryGenerateWithGemini(modelName, fullPrompt);
          const data = parseInvoiceJson(result.text);

          return res.status(200).json({
            success: true,
            provider: "gemini",
            model: result.modelName,
            data,
          });
        } catch (err) {
          const classified = classifyGeminiError(err);
          console.warn(`Gemini model ${modelName} failed:`, classified.message);
          providerErrors.gemini = classified;

          // Stop trying remaining Gemini models for key errors, then fall back to Groq
          if (
            classified.type === "LEAKED_KEY" ||
            classified.type === "INVALID_KEY"
          ) {
            break;
          }
        }
      }
    }

    // 2. Fall back to Groq if Gemini is unavailable or failed
    if (GROQ_API_KEY) {
      for (const modelName of GROQ_MODEL_CANDIDATES) {
        try {
          const result = await tryGenerateWithGroq(modelName, fullPrompt);
          const data = parseInvoiceJson(result.text);

          return res.status(200).json({
            success: true,
            provider: "groq",
            model: result.modelName,
            data,
          });
        } catch (err) {
          const classified = classifyGroqError(err);
          console.warn(`Groq model ${modelName} failed:`, classified.message);
          providerErrors.groq = classified;

          if (classified.type === "INVALID_KEY") {
            break;
          }
        }
      }
    }

    const primaryError = providerErrors.groq || providerErrors.gemini || {
      type: "UNKNOWN",
      message: "All configured AI providers failed.",
    };

    return res.status(502).json({
      success: false,
      message: "AI generation failed across all configured providers.",
      errorType: primaryError.type,
      detail: primaryError.message,
      errors: providerErrors,
    });
  } catch (err) {
    console.error("AI invoice generation error:", err);

    return res.status(500).json({
      success: false,
      message: "Internal server error during AI invoice generation.",
      detail: err?.message || String(err),
    });
  }
});

export default aiInvoiceRouter;
