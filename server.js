import "dotenv/config";
import express from "express";
import rateLimit from "express-rate-limit";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KEY = process.env.GEMINI_API_KEY;
const MODEL = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

if (!KEY) {
  console.error("GEMINI_API_KEY manquante dans .env");
  process.exit(1);
}

const app = express();

app.use(express.json({ limit: "12mb" }));

app.use("/api/", rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  message: { error: { message: "Trop de demandes. Réessaie plus tard." } }
}));

app.get("/manifest.json", (_, res) => {
  res.sendFile(path.join(__dirname, "manifest.json"));
});

app.get("/icon.png", (_, res) => {
  res.sendFile(path.join(__dirname, "icon.png"));
});

app.get("/.well-known/assetlinks.json", (_, res) => {
  res.type("application/json");
res.sendFile(path.join(__dirname, ".well-known", "assetlinks.json"), { dotfiles: "allow" });
});
app.get("/", (_, res) => {
  res.sendFile(path.join(__dirname, "bosser-dur.html"));
});
app.get("/health", (_, res) => {
  res.json({ status: "ok", app: "BOSSER DUR" });
});

app.post("/api/ia", async (req, res) => {
  const { system, content } = req.body || {};

  if (!Array.isArray(content)) {
    return res.status(400).json({
      error: { message: "Requête invalide." }
    });
  }

  const parts = [];

  for (const item of content) {
    if (item.type === "text" && typeof item.text === "string") {
      parts.push({ text: item.text });
    }

    if (
      item.type === "image" &&
      item.source?.type === "base64" &&
      item.source.data
    ) {
      parts.push({
        inlineData: {
          mimeType: item.source.media_type || "image/jpeg",
          data: item.source.data
        }
      });
    }
  }

  if (!parts.length) {
    return res.status(400).json({
      error: { message: "Aucun contenu reçu." }
    });
  }

  try {
    let response;
    let data;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": KEY
            },
            body: JSON.stringify({
              systemInstruction: {
                parts: [{ text: String(system || "") }]
              },
              contents: [{ role: "user", parts }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 3000,
                responseMimeType: "application/json"
              }
            }),
            signal: AbortSignal.timeout(90000)
          }
        );

        data = await response.json();

        if (response.ok) break;

        if (![429, 500, 502, 503, 504].includes(response.status)) break;

      } catch (error) {
        if (attempt === 3) throw error;
      }

      if (attempt < 3) {
        console.log(`Nouvelle tentative Gemini : ${attempt + 1}/3`);
        await new Promise(resolve => setTimeout(resolve, attempt * 2000));
      }
    }

    if (!response.ok) {
      console.error("Erreur Gemini :", response.status);
      return res.status(response.status).json({
        error: {
          message: data.error?.message || "Erreur du service Gemini."
        }
      });
    }

    const text = (data.candidates?.[0]?.content?.parts || [])
      .map(part => part.text || "")
      .join("");

    if (!text) {
      return res.status(502).json({
        error: { message: "Gemini n'a pas fourni de réponse exploitable." }
      });
    }

    res.json({
      content: [{ type: "text", text }]
    });

  } catch (error) {
    console.error("Erreur serveur :", error.message);

    res.status(502).json({
      error: { message: "Service IA temporairement indisponible." }
    });
  }
});

app.listen(process.env.PORT || 3000, "0.0.0.0", () => {
  console.log("BOSSER DUR est démarré.");
});
