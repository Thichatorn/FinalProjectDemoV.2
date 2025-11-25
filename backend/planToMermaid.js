// backend/planToMermaid.js
export function planToMermaid(plan) {
  const safeId = s => String(s || "").replace(/[^\w-]/g, "_");
  const q = s => String(s || "").replace(/"/g, '\\"').trim();

  const nodeLine = (n) => {
    const id = safeId(n.id);
    const L  = q(n.label || n.id);
    if (n.type === "start" || n.type === "end") return `${id}([${L}])`;
    if (n.type === "decision") return `${id}{"${L}"}`;
    return `${id}["${L}"]`; // process/default
  };

  const nodes = (plan.nodes || []).map(n => `  ${nodeLine(n)}`).join("\n");
  const edges = (plan.edges || []).map(e => {
    const from = safeId(e.from), to = safeId(e.to);
    const lab = e.label ? `|${q(e.label)}|` : "";
    return `  ${from} -->${lab} ${to}`;
  }).join("\n");

  return `flowchart TD\n${nodes}\n${edges}\n`;
}
