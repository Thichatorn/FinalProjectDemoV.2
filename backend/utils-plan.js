// backend/utils-plan.js

/** ดักคีย์เวิร์ดคร่าว ๆ ว่าควรมีลูป/มี decision ไหม */
// export function extractHints(text) {
//   const t = (text || "").toLowerCase();
//   const loopKw = ["ทำซ้ำ","วนซ้ำ","อีกครั้ง","ใหม่","ซ้ำ","กลับไป","ย้อนกลับ","จนกว่า",
//                   "นัดสอบใหม่","สมัครใหม่","ส่งใหม่","แก้ไขแล้วส่งอีกครั้ง","repeat","again","retry","go back","until","loop"];
//   const decKw  = ["ถ้า","หาก","หรือไม่","ผ่านหรือไม่","ครบหรือไม่","ตรวจสอบ","เงื่อนไข","if","whether","check","validate"];
//   const hasLoop = loopKw.some(k => t.includes(k));
//   const hasDecision = decKw.some(k => t.includes(k));
//   return { hasLoop, hasDecision };
// }

export function extractHints(rawText) {
  const text = (rawText || "")
    .toLowerCase()
    .replace(/\s+/g, " "); // normalize ช่องว่าง

  // คีย์เวิร์ดที่สื่อว่า "มีเงื่อนไข / การตัดสินใจ"
  const DECISION_PATTERNS = [
    // ไทย
    "ถ้า ", "หาก ", "ในกรณีที่", "หรือไม่",
    "ผ่านหรือไม่", "ครบหรือไม่",
    "ตรวจสอบ", "ตรวจเช็ค", "พิจารณา",
    "อนุมัติ", "ไม่ผ่าน", "ปฏิเสธคำขอ",
    "ตรวจเอกสาร", "ตรวจความครบถ้วน",
    // อังกฤษ
    "if ", "if(", "whether", "check ", "verify ", "approval", "approve", "reject"
  ];

  // คีย์เวิร์ดที่สื่อว่า "มีการวนซ้ำ / ทำใหม่ / ย้อนกลับ"
  const LOOP_PATTERNS = [
    // ไทย
    "ทำซ้ำ", "วนซ้ำ", "ซ้ำเดิม",
    "อีกครั้ง", "ใหม่อีกครั้ง",
    "นัดใหม่", "สมัครใหม่", "สอบใหม่", "ยื่นขอใหม่",
    "กลับไป", "ย้อนกลับไป", "ย้อนกลับไปขั้นตอน", "ย้อนกลับไปที่ขั้นตอน",
    "กลับไปเริ่ม", "ไปเริ่มต้นใหม่",
    // อังกฤษ
    "repeat", "loop", "again", "retry", "try again", "go back",
    "until ", "repeat the process"
  ];

  const hasDecision = DECISION_PATTERNS.some(k => text.includes(k));
  const hasLoop = LOOP_PATTERNS.some(k => text.includes(k));

  return { hasDecision, hasLoop };
}

/** ล้าง/ซ่อม plan ขั้นต่ำให้แปลงเป็น Mermaid ได้เสมอ */
export function repairPlan(plan) {
  let nodes = (plan?.nodes || []).filter(n => n && n.id);
  let edges = (plan?.edges || []).filter(e => e && e.from && e.to);

  // กัน id ซ้ำ
  const seen = new Set();
  nodes = nodes.map(n => {
    let id = String(n.id);
    while (seen.has(id)) id = id + "_2";
    seen.add(id);
    return { ...n, id };
  });

  // เติม entry
  const entry = plan?.entry && seen.has(plan.entry) ? plan.entry : nodes[0]?.id || "start";

  // สะอาด label
  const clean = s => String(s || "").replace(/"/g, '\\"').trim();
  nodes = nodes.map(n => ({ ...n, label: clean(n.label) }));
  edges = edges.map(e => ({ ...e, label: e.label ? clean(e.label) : "" }));

  // ถ้าไม่มีโหนดเลย ใส่โครงขั้นต่ำ
  if (!nodes.length) {
    nodes = [
      { id: "start", label: "Start", type: "start" },
      { id: "end",   label: "End",   type: "end"   },
    ];
    edges = [{ from: "start", to: "end", label: "" }];
  }
  return { ...plan, nodes, edges, entry };
}

/** มี back-edge (เส้นย้อนกลับ) ไหม? */
export function hasBackEdge(plan) {
  const idx = Object.fromEntries((plan.nodes || []).map((n, i) => [n.id, i]));
  return (plan.edges || []).some(e => (idx[e.from] ?? 0) > (idx[e.to] ?? 0));
}

/** เติมลูปง่ายๆ ถ้ารู้อยู่แล้วว่าควรมีแต่ยังไม่มี (heuristic) */
export function addSimpleLoop(plan) {
  const p = { ...plan, nodes: [...plan.nodes], edges: [...plan.edges] };
  if (p.nodes.length < 2) return p;
  const lastProc = [...p.nodes].reverse().find(n => n.type !== "start" && n.type !== "end");
  const firstProc = p.nodes.find(n => n.type !== "start" && n.type !== "end") || p.nodes[0];
  if (!lastProc || !firstProc || lastProc.id === firstProc.id) return p;
  p.edges.push({ from: lastProc.id, to: firstProc.id, label: "Repeat" });
  return p;
}

/** ตรวจโครงสร้างตามแนวคิด BPMN ขั้นพื้นฐานบน JSON plan */
export function validateBPMN(plan) {
  const nodes = (plan?.nodes || []).filter(n => n && n.id);
  const edges = (plan?.edges || []).filter(e => e && e.from && e.to);
  const issues = [];

  if (!nodes.length) {
    issues.push({
      type: "empty-plan",
      severity: "error",
      message: "แผนผังไม่มีโหนดใด ๆ"
    });
    return { ok: false, issues, entry: null };
  }

  const byId = new Map(nodes.map(n => [n.id, n]));
  const outMap = new Map();
  const inMap = new Map();

  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue;
    if (!outMap.has(e.from)) outMap.set(e.from, []);
    if (!inMap.has(e.to)) inMap.set(e.to, []);
    outMap.get(e.from).push(e);
    inMap.get(e.to).push(e);
  }

  const starts = nodes.filter(n => n.type === "start");
  const ends   = nodes.filter(n => n.type === "end");

  // 1) start / end ตามแนวคิด BPMN
  if (starts.length === 0) {
    issues.push({
      type: "no-start",
      severity: "error",
      message: "ไม่พบโหนดเริ่มต้น (type = 'start')"
    });
  }
  if (starts.length > 1) {
    issues.push({
      type: "multi-start",
      severity: "warning",
      message: "พบโหนดเริ่มต้นมากกว่า 1 จุด",
      nodes: starts.map(n => n.id)
    });
  }

  if (ends.length === 0) {
    issues.push({
      type: "no-end",
      severity: "error",
      message: "ไม่พบโหนดสิ้นสุด (type = 'end')"
    });
  }

  // 2) decision/gateway ต้องมีทางออก >= 2 และไม่ควรไม่มี label ทั้งหมด
  for (const n of nodes) {
    if (n.type !== "decision") continue;
    const outs = outMap.get(n.id) || [];
    if (outs.length < 2) {
      issues.push({
        type: "decision-out-degree",
        severity: "warning",
        message: `โหนด decision "${n.id}" มีทางออกน้อยกว่า 2 เส้น`,
        node: n.id
      });
    }
    const unlabeled = outs.filter(e => !e.label);
    if (unlabeled.length > 0) {
      issues.push({
        type: "decision-unlabeled-branch",
        severity: "warning",
        message: `โหนด decision "${n.id}" มีเส้นทางที่ไม่มี label (เช่น Yes/No)`,
        node: n.id
      });
    }
  }

  // 3) โหนดตัน (dead-end) ที่ไม่ใช่ end
  for (const n of nodes) {
    if (n.type === "end") continue;
    const outs = outMap.get(n.id) || [];
    if (outs.length === 0) {
      issues.push({
        type: "dead-end",
        severity: "warning",
        message: `โหนด "${n.id}" ไม่มีเส้นทางออก และไม่ได้เป็น end`,
        node: n.id
      });
    }
  }

  // 4) Reachability จาก entry → ควรไปถึงทุกโหนด และควรมีเส้นทางถึง end
  const entryId =
    (plan?.entry && byId.has(plan.entry))
      ? plan.entry
      : (starts[0]?.id || nodes[0].id);

  const reachable = new Set();
  if (entryId && byId.has(entryId)) {
    const queue = [entryId];
    reachable.add(entryId);
    while (queue.length) {
      const cur = queue.shift();
      const outs = outMap.get(cur) || [];
      for (const e of outs) {
        if (!reachable.has(e.to) && byId.has(e.to)) {
          reachable.add(e.to);
          queue.push(e.to);
        }
      }
    }
  } else {
    issues.push({
      type: "no-entry",
      severity: "error",
      message: "ไม่มี entry ที่ชัดเจนในแผนผัง"
    });
  }

  const unreachableNodes = nodes.filter(n => !reachable.has(n.id));
  if (unreachableNodes.length > 0) {
    issues.push({
      type: "unreachable-node",
      severity: "warning",
      message: "มีโหนดที่ไม่สามารถเข้าถึงจากจุดเริ่มต้นได้",
      nodes: unreachableNodes.map(n => n.id)
    });
  }

  const reachableEnd = ends.some(n => reachable.has(n.id));
  if (ends.length > 0 && !reachableEnd) {
    issues.push({
      type: "no-reachable-end",
      severity: "error",
      message: "ไม่มีเส้นทางจาก entry ไปยังโหนดสิ้นสุดใด ๆ"
    });
  }

  const ok = issues.length === 0;
  return { ok, issues, entry: entryId };
}

