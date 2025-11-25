// backend/server.js  (Node >= 18, ESM, ใช้ RegExp สำหรับ catch-all)
import express from "express";
import cors from "cors";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

import { llmPass1_toJSON, textToMermaid } from "./llm.js";
import { planToMermaid } from "./planToMermaid.js";
import {
  extractHints,
  repairPlan,
  hasBackEdge,
  addSimpleLoop,
  validateBPMN,   // 👈 เพิ่มบรรทัดนี้
} from "./utils-plan.js";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

// __dirname (ESM)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// เสิร์ฟ frontend (ปรับ path หากโครงสร้างต่าง)
const FRONTEND_DIR = path.join(__dirname, "../frontend");
app.use(express.static(FRONTEND_DIR));

// helpers
const isMermaidLike = (s = "") =>
  /^\s*(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram|erDiagram)\b/i.test(s);
const stripCodeFences = (s = "") =>
  String(s).replace(/```mermaid/gi, "```").replace(/```/g, "").trim();

// health
app.get("/health", (_req, res) => res.json({ ok: true }));

// API 2-pass
// API 2-pass
app.post("/api/flowchart", async (req, res) => {
  const userText = (req.body?.text || req.body?.userText || "").trim();
  const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  if (!userText) {
    return res.status(400).json({ error: 'Missing "text" (or "userText") in request body', requestId });
  }

  // 👇 เริ่มจับเวลา
  const t0 = Date.now();

  try {
    if (isMermaidLike(userText)) {
      const tEnd = Date.now();
      const timing = {
        total_ms: tEnd - t0,
        phase: "direct-mermaid",
      };
      return res.json({ requestId, mermaid: stripCodeFences(userText), timing });
    }

    const hints = extractHints(userText);
    console.log("HINTS:", hints);

    const t1 = Date.now();
    let plan = await llmPass1_toJSON(userText, hints);   // LLM JSON pass
    const t2 = Date.now();

    plan = repairPlan(plan);
    if (hints.hasLoop && !hasBackEdge(plan)) {
      plan = addSimpleLoop(plan);
    }

    const bpmn = validateBPMN(plan);

    // debug log
    console.log("=== PLAN JSON ===");
    console.dir(plan, { depth: null });
    console.log("=== BPMN RESULT ===");
    console.dir(bpmn, { depth: null });

    let mermaid = planToMermaid(plan);                   // render pass
    const t3 = Date.now();

    // สร้าง object เวลา
    const timing = {
      total_ms: t3 - t0,
      llm_ms: t2 - t1,
      render_ms: t3 - t2,
    };
    console.log("TIMING:", timing);

    if (!isMermaidLike(mermaid)) {
      const direct = await textToMermaid(userText);
      const m2 = stripCodeFences(direct?.mermaid || "");
      const tEnd = Date.now();
      const timingFallback = {
        total_ms: tEnd - t0,
        llm_ms: t2 - t1,
        render_ms: t3 - t2,
        fallback_extra_ms: tEnd - t3,
      };
      console.log("TIMING (fallback):", timingFallback);

      if (!isMermaidLike(m2)) {
        return res.status(502).json({
          requestId,
          error: "LLM did not return valid Mermaid (even after fallback).",
          mermaidCandidate: m2,
          plan,
          bpmn,
          timing: timingFallback,
        });
      }
      return res.json({ requestId, mermaid: m2, plan, bpmn, timing: timingFallback, fallback: true });
    }

    // เคสปกติ
    return res.json({ requestId, mermaid, plan, bpmn, timing });
  } catch (err) {
    try {
      const direct = await textToMermaid(userText);
      const m2 = stripCodeFences(direct?.mermaid || "");
      const tEnd = Date.now();
      const timing = {
        total_ms: tEnd - t0,
        phase: "error-fallback",
      };
      if (isMermaidLike(m2)) {
        return res.json({
          requestId,
          mermaid: m2,
          fallback: true,
          error: String(err?.message || err),
          timing,
        });
      }
    } catch {}
    const tEnd = Date.now();
    return res.status(500).json({
      requestId,
      error: String(err?.message || err),
      timing: { total_ms: tEnd - t0, phase: "error" },
    });
  }
});


// ✅ ใช้ RegExp จับทุกเส้นทาง แทน "*" หรือ "/*"
app.get(/.*/, (_req, res) => {
  res.sendFile(path.join(FRONTEND_DIR, "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server listening on ${PORT} (serving: ${FRONTEND_DIR})`);
});


