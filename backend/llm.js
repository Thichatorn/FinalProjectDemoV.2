// backend/llm.js  (ESM, Node >= 18)
import fetch from "node-fetch";

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
const OLLAMA_MODEL    = process.env.OLLAMA_MODEL    || "qwen2.5:7b-instruct";

/**
 * เรียก Ollama ให้สร้างข้อความตอบกลับ
 * - ถ้า {json:true} จะพยายาม parse เป็น JSON object
 */
async function callOllama(prompt, { json = false } = {}) {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      prompt,
      stream: false,
      options: { temperature: 0.1 }
    })
  });

  if (!res.ok) throw new Error(`Ollama ${res.status}`);
  const data = await res.json();
  const out = (data.response || "").trim();

  if (json) {
    try { return JSON.parse(out); }
    catch { throw new Error("LLM did not return valid JSON"); }
  }
  return out;
}

/**
 * PASS-1: ขอ "แผนแบบ JSON" จากข้อความผู้ใช้
 * - hints.hasLoop / hints.hasDecision ใช้เพื่อชี้นำให้มีลูป/decision
 */
export async function llmPass1_toJSON(userText, hints = { hasLoop:false, hasDecision:false }) {
  const sys = `You are a planner that reads a natural-language description of a procedure (often in Thai) and converts it into a clean flowchart plan in JSON.

You MUST output only valid JSON that follows this schema (no comments, no extra text):

{
  "nodes": [
    { "id": "string", "label": "string", "type": "start|process|decision|end" }
  ],
  "edges": [
    { "from": "string", "to": "string", "label": "string (e.g. Yes/No or empty)" }
  ],
  "entry": "string"
}

Guidelines for nodes:
- Use type="start" for the first step (เริ่มต้นกระบวนการ).
- Use type="end" for final outcomes (เช่น ได้รับอนุญาต, เสร็จสิ้นกระบวนการ).
- Use type="process" for normal actions/steps.
- Use type="decision" only for conditions / branching (เช่น ถ้าเอกสารครบหรือไม่, ผ่านหรือไม่).
- Node ids should be short and unique: "s1", "p1", "p2", "g1", "e1", etc.
- Labels should be short (<= 10 words) and in the user's language (Thai or English from the input).

Guidelines for edges:
- Connect steps in the correct order of the described process.
- For decision nodes, create 2 outgoing edges when appropriate, with labels such as "Yes" / "No" or short Thai labels.
- For normal process steps, the label can be empty "".

Global rules:
- Every id used in edges.from / edges.to MUST exist in nodes.
- "entry" MUST be the id of the first node to start from (usually the start node).
- Do NOT create isolated nodes that are never used.
- Do NOT split tiny details into many nodes. Merge trivial micro-steps into a single clear step.
- The total number of nodes is usually between 5 and 20, unless the text is extremely long.

Loop / repetition rules:
- If the text clearly mentions repetition, going back, or doing something again (เช่น "ทำซ้ำ", "วนซ้ำ", "นัดใหม่", "สมัครใหม่", "สอบใหม่", "กลับไป", "ยื่นขอใหม่", "until", "repeat", "go back"), add at least one loop edge from a later process node back to an earlier process node **when appropriate**.
- Otherwise, avoid adding loops that are not clearly implied by the text.

Decision rules:
- If the text clearly contains conditions or checking (เช่น "ถ้า", "หรือไม่", "ผ่านหรือไม่", "ตรวจสอบ", "if", "whether"), include at least one decision node (type="decision") where that condition happens, and label its outgoing edges.
- If the text does not describe any condition, avoid unnecessary decision nodes.

Example (for understanding the format only):

[EXAMPLE INPUT]
ผู้สมัครเตรียมเอกสาร จากนั้นลงทะเบียนออนไลน์และจองคิว ถึงวันนัดไปยื่นเอกสาร เจ้าหน้าที่ตรวจสอบความครบถ้วน ถ้าขาดให้กลับไปเตรียมและนัดใหม่ ถ้าครบให้ชำระค่าธรรมเนียม แล้วเข้าสอบทฤษฎี ถ้าไม่ผ่านให้นัดสอบใหม่ ถ้าผ่านให้รอผลและรับใบอนุญาต

[EXAMPLE OUTPUT JSON]
{
  "entry": "s1",
  "nodes": [
    { "id": "s1", "label": "เริ่มสมัคร", "type": "start" },
    { "id": "p1", "label": "เตรียมเอกสาร", "type": "process" },
    { "id": "p2", "label": "ลงทะเบียนและจองคิว", "type": "process" },
    { "id": "p3", "label": "ยื่นเอกสาร", "type": "process" },
    { "id": "g1", "label": "เอกสารครบหรือไม่", "type": "decision" },
    { "id": "p4", "label": "ชำระค่าธรรมเนียม", "type": "process" },
    { "id": "p5", "label": "เข้าสอบทฤษฎี", "type": "process" },
    { "id": "g2", "label": "สอบผ่านหรือไม่", "type": "decision" },
    { "id": "e1", "label": "ได้รับใบอนุญาต", "type": "end" }
  ],
    "edges": [
    { "from": "s1", "to": "p1", "label": "" },
    { "from": "p1", "to": "p2", "label": "" },
    { "from": "p2", "to": "p3", "label": "" },
    { "from": "p3", "to": "g1", "label": "" },
    { "from": "g1", "to": "p1", "label": "ไม่ครบ" },
    { "from": "g1", "to": "p4", "label": "ครบ" },
    { "from": "p4", "to": "p5", "label": "" },
    { "from": "p5", "to": "g2", "label": "" },
    { "from": "g2", "to": "p5", "label": "ไม่ผ่าน" },
    { "from": "g2", "to": "e1", "label": "ผ่าน" }
  ]
}

Now generate ONLY the JSON object for the NEW INPUT.
Do NOT wrap it in backticks.
Do NOT add any explanations or comments.
`;

  // ใช้ hints จาก extractHints มาช่วยเสริมคำสั่ง
  const lines = [];
  if (hints?.hasDecision) {
    lines.push("- The analyzer detected decision/condition words in the input → include at least one meaningful decision node.");
  } else {
    lines.push("- The analyzer did NOT strongly detect decision words → only add decision nodes if you are very sure from the text.");
  }

  if (hints?.hasLoop) {
    lines.push("- The analyzer detected repetition / going-back words → model at least one appropriate loop edge if it makes sense.");
  } else {
    lines.push("- The analyzer did NOT detect repetition words → avoid adding loops that are not clearly described.");
  }

  const hintsBlock = lines.length
    ? `\n\n[HINTS FROM ANALYZER]\n${lines.join("\n")}`
    : "";

  const prompt = `${sys}${hintsBlock}\n\n[NEW INPUT]\n${userText}\n\n[OUTPUT JSON]\n`;
  return await callOllama(prompt, { json: true });
}


/**
 * โหมดตรง: ขอ Mermaid จาก LLM โดยตรง (ใช้เป็น fallback)
 */
export async function textToMermaid(userText) {
  const sys = `You convert the following text into Mermaid flowchart.
Return ONLY Mermaid. First line must be "flowchart TD".`;
  const prompt = `${sys}\n\n[INPUT]\n${userText}\n\n[OUTPUT]\n`;
  const mermaid = await callOllama(prompt, { json: false });
  return { mermaid };
}
