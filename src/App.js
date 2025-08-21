import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Download, ClipboardList, Settings2, Trash2, Sparkles, CheckCircle2, Copy, Cloud } from "lucide-react";

// =====================================
// Action Item Tracker – Web App (Starter)
// Fireworks (Dobby) extractor • Clean JSX • Sentient-style UI
// - Fixed: stray test harness & 'return outside of function' removed
// - Fixed: mismatched/extra closing tags
// - JSON Schema output from Fireworks for reliable parsing
// - Cards/Table view with scrollable results, non-overlapping header
// - Sentient-like palette (white/black base, orange CTA, green highlights)
// =====================================

/** @typedef {{ id:string, task:string, owner:string, deadline?:string, source?:string, confidence:number }} Task */

// -------------------------------------
// Sample
// -------------------------------------
const SAMPLE = `Sarah: We need the Q3 deck. John will send the deck by Friday.
Alex: I'll review the pricing sheet and update by 8/24.
@mia can you schedule the client call on Tuesday?
Priya: I'll draft the launch email and share tomorrow.
Note: follow up with Ops about the test failures.
`;

// -------------------------------------
// Utils
// -------------------------------------
const downloadCSV = (filename, csv) => {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const toCSV = (rows) => {
  const header = ["Task", "Owner", "Deadline", "Confidence", "Source"];
  const esc = (s) => '"' + (s || "").replace(/"/g, '""') + '"';
  const body = rows
    .map((r) => [r.task, r.owner, r.deadline || "", r.confidence.toFixed(2), r.source || ""].map(esc).join(","))
    .join("\n");
  return header.join(",") + "\n" + body;
};

// Confidence color/labels
const confidenceMeta = (c) => {
  const pct = Math.round((Number(c) || 0) * 100);
  if (pct >= 80) return { label: 'High confidence', bar: 'bg-green-500', text: 'text-green-600', dot: 'bg-green-500' };
  if (pct >= 50) return { label: 'Medium confidence', bar: 'bg-orange-500', text: 'text-orange-600', dot: 'bg-orange-500' };
  return { label: 'Low confidence', bar: 'bg-red-500', text: 'text-red-600', dot: 'bg-red-500' };
};

// -------------------------------------
// Fireworks (Dobby) extractor — JSON Schema enforced
// -------------------------------------
const FIREWORKS_CHAT_URL = "https://api.fireworks.ai/inference/v1/chat/completions";
const defaultDobbyModel = "accounts/sentientfoundation-serverless/models/dobby-mini-unhinged-plus-llama-3-1-8b";

/**
 * @param {string} text
 * @param {string} apiKey
 * @param {string} model
 * @returns {Promise<Task[]>}
 */
async function fireworksExtract(text, apiKey, model = defaultDobbyModel) {
  if (!apiKey) throw new Error("Missing Fireworks API key");

  const system = "You are a precise action-item extractor. Return only JSON per schema. No extra text.";
  const user = `Extract action items from the conversation.\nOutput MUST be a JSON object with key \"items\" as an array.\nEach item MUST be: { task: string, owner: string, deadline: string, confidence: number, source: string }.\n- \"owner\" may be \"\" if unknown\n- \"deadline\" may be \"\" if unknown\n- \"confidence\" is 0..1\nConversation:\n\n${text}`;

  const jsonSchema = {
    name: "action_items_schema",
    schema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              task: { type: "string" },
              owner: { type: "string" },
              deadline: { type: "string" },
              confidence: { type: "number" },
              source: { type: "string" }
            },
            required: ["task", "owner", "deadline", "confidence", "source"]
          }
        }
      },
      required: ["items"]
    }
  };

  const body = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user }
    ],
    temperature: 0.2,
    response_format: { type: "json_schema", json_schema: jsonSchema }
  };

  const res = await fetch(FIREWORKS_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Fireworks error ${res.status}: ${txt || res.statusText}`);
  }
  const data = await res.json();

  // Prefer message.content; fallbacks if the provider wraps output
  let content = data?.choices?.[0]?.message?.content || "";
  if (!content && data?.choices?.[0]?.message?.tool_calls?.length) {
    try { content = data.choices[0].message.tool_calls[0].function?.arguments || ""; } catch {}
  }
  if (!content) {
    content = data?.output_text || data?.output || "";
  }

  // Strip fenced code blocks like ```json ... ```
  if (/```/m.test(content)) {
    const m = content.match(/```json\n([\s\S]*?)```/i) || content.match(/```([\s\S]*?)```/);
    if (m) content = m[1] || m[0].replace(/```/g, "");
  }

  // Parse JSON; robust fallback if wrapped
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    let m = content.match(/\{[\s\S]*\}/);
    if (!m) m = content.match(/\[[\s\S]*\]/);
    if (m) parsed = JSON.parse(m[0]);
    else throw new Error("Model did not return JSON");
  }

  const arr = Array.isArray(parsed) ? parsed : (parsed.items || parsed.tasks || parsed.action_items || []);
  if (!Array.isArray(arr)) throw new Error("Unexpected JSON format from model");

  const tasks = arr.map((r, idx) => ({
    id: `${idx}-${Math.random().toString(36).slice(2, 7)}`,
    task: String(r.task || r.title || r.action || "").trim(),
    owner: String(r.owner || r.assignee || "").trim(),
    deadline: r.deadline ? String(r.deadline) : "",
    source: String(r.source || r.sentence || "").trim(),
    confidence: Math.max(0, Math.min(1, Number(r.confidence ?? 0.8)))
  })).filter(t => t.task);

  return tasks;
}

// -------------------------------------
// React App
// -------------------------------------
export default function ActionItemTrackerApp() {
  const [input, setInput] = useState(SAMPLE);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [copiedRowId, setCopiedRowId] = useState(null);
  const [viewMode, setViewMode] = useState("cards"); // "cards" | "table"
  const [fwKey, setFwKey] = useState("");
  const [fwModel, setFwModel] = useState(defaultDobbyModel);
  const [errorMsg, setErrorMsg] = useState("");

  const handleExtract = async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      if (!fwKey) throw new Error("Enter your Fireworks API key");
      const model = fwModel && fwModel.trim() ? fwModel.trim() : defaultDobbyModel;
      const out = await fireworksExtract(input, fwKey, model);
      setTasks(out);
      if (!out.length) setErrorMsg("No tasks returned. Verify API key/model and try with a longer transcript.");
    } catch (e) {
      setErrorMsg(e?.message || String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleExportCSV = () => {
    const csv = toCSV(tasks);
    downloadCSV(`action-items-${new Date().toISOString().slice(0,10)}.csv`, csv);
  };

  const handleCopyRow = async (t) => {
    const line = `• ${t.task} — Owner: ${t.owner || "TBD"}${t.deadline ? ` — Deadline: ${t.deadline}` : ""}`;
    try { await navigator.clipboard.writeText(line); } catch {}
    setCopiedRowId(t.id);
    setTimeout(() => setCopiedRowId(null), 1200);
  };

  const table = useMemo(() => tasks, [tasks]);

  return (
    <div className="min-h-screen w-full bg-white text-gray-900 pb-20 sm:pb-0">
      {/* Header */}
      <header className="sticky top-0 z-10 bg-white border-b text-[#111]">
        <div className="max-w-6xl mx-auto flex items-center gap-3 p-4">
          <ClipboardList className="h-6 w-6" />
          <h1 className="text-xl font-semibold tracking-tight">Action Item Tracker</h1>
          <span className="ml-auto text-xs/relaxed opacity-90">Fireworks (Dobby)</span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto p-4 grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Left Panel: Input */}
        <section className="lg:col-span-3">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="bg-white rounded-2xl shadow p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5" />
              <h2 className="text-lg font-medium">Paste transcript, chat, or email thread</h2>
            </div>

            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Paste conversation here..."
              className="w-full h-40 sm:h-56 rounded-xl border border-gray-200 p-3 focus:outline-none focus:ring-2 focus:ring-[#00FF85] bg-white/80"
            />

            <div className="flex items-center gap-3 flex-wrap w-full gap-y-2">
              <button
                onClick={handleExtract}
                disabled={loading || !fwKey}
                className="w-full sm:w-auto min-h-10 px-4 py-2 rounded-xl bg-[#FF6B00] text-white hover:bg-[#E85F00] disabled:opacity-60 shadow-sm"
              >
                {loading ? "Extracting..." : (!fwKey ? "Enter API key to Extract" : "Extract Tasks")}
              </button>

              <div className="ml-auto text-sm flex items-center gap-2">
                <Settings2 className="h-4 w-4" /> Fireworks · Dobby
              </div>
            </div>

            <div className="rounded-xl border p-3 bg-[#F9F9F9] space-y-2">
              <div className="flex items-center gap-2 text-sm font-medium"><Cloud className="h-4 w-4"/> Fireworks settings</div>
              <label className="block text-xs text-gray-600">API Key</label>
              <input value={fwKey} type="password" autoComplete="off" inputMode="text" onChange={(e)=>setFwKey(e.target.value)} placeholder="fwk_..." className="w-full border rounded-lg px-2 py-2"/>
              <label className="block text-xs text-gray-600 mt-2">Model ID</label>
              <input value={fwModel} onChange={(e)=>setFwModel(e.target.value)} className="w-full border rounded-lg px-2 py-2"/>
              <p className="text-[11px] text-gray-500 mt-1">Calls Fireworks from the browser. For production or to avoid CORS, proxy this via your backend.</p>
            </div>

            {errorMsg && (
              <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-2">
                {errorMsg}
              </div>
            )}
          </motion.div>
        </section>

        {/* Right Panel: Results */}
        <section className="lg:col-span-2">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl shadow overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.96)', border: '1px solid #e5e7eb' }}>
            <div className="max-h-[60vh] sm:max-h-[70vh] overflow-y-auto">
              {/* Panel header (not sticky; scrolls under global header) */}
              <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b bg-white/0">
                <CheckCircle2 className="h-5 w-5 text-[#00FF85]" />
                <h2 className="text-lg font-medium">Extracted Tasks</h2>
                <div className="ml-auto flex items-center gap-2">
                  <div className="text-xs border rounded-lg overflow-hidden">
                    <button onClick={() => setViewMode('cards')} className={`px-2 py-1 ${viewMode==='cards' ? 'bg-black text-white' : 'bg-white'}`}>Cards</button>
                    <button onClick={() => setViewMode('table')} className={`px-2 py-1 ${viewMode==='table' ? 'bg-black text-white' : 'bg-white'}`}>Table</button>
                  </div>
                  <button onClick={handleExportCSV} disabled={!tasks.length} className="min-h-10 px-3 py-2 rounded-lg border hover:bg-gray-50 disabled:opacity-50 flex items-center gap-2 text-sm bg-white/90">
                    <Download className="h-4 w-4" /> Export CSV
                  </button>
                </div>
              </div>

              <div className="p-4">
                {!tasks.length ? (
                  <p className="text-sm text-gray-500">No tasks yet. Paste a conversation and click <b>Extract Tasks</b>.</p>
                ) : (
                  viewMode === 'cards' ? (
                    <div className="grid grid-cols-1 gap-3">
                      {table.map((t) => (
                        <div key={t.id} className="rounded-xl border p-3 hover:shadow-sm transition bg-white">
                          <div className="flex items-start gap-3">
                            <div className="flex-1">
                              <input
                                className="w-full text-base font-medium leading-snug border rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#00FF85]"
                                value={t.task}
                                onChange={(e) => setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, task: e.target.value } : x)))}
                                placeholder="Clear, actionable task"
                              />
                              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                                <span className="inline-flex items-center gap-1 rounded-full border px-2 py-1">
                                  <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#111111] text-white text-[10px] uppercase">{(t.owner||'T').slice(0,1)}</span>
                                  <span className="text-gray-700">{t.owner || 'TBD'}</span>
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full border px-2 py-1">
                                  <span className="w-2 h-2 rounded-full bg-[#FF6B00]"></span>
                                  <span className="text-gray-700">{t.deadline || 'No deadline'}</span>
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full border px-2 py-1" title={`${Math.round(t.confidence * 100)}% — ${confidenceMeta(t.confidence).label}`}>
                                  <span className={`w-2 h-2 rounded-full ${confidenceMeta(t.confidence).dot}`}></span>
                                  <span className={`text-gray-700 ${confidenceMeta(t.confidence).text}`}>{Math.round(t.confidence * 100)}% conf</span>
                                </span>
                              </div>
                              {t.source && (
                                <div className="text-[11px] text-gray-500 mt-2 line-clamp-2">“{t.source}”</div>
                              )}
                            </div>
                            <div className="flex flex-col items-end gap-2">
                              <button
                                className={`px-2 py-1 min-h-9 rounded-lg border text-xs flex items-center gap-1 ${copiedRowId === t.id ? 'bg-green-50 border-green-300' : 'hover:bg-gray-50'}`}
                                onClick={() => handleCopyRow(t)}
                              >
                                <Copy className="h-3 w-3" /> {copiedRowId === t.id ? 'Copied' : 'Copy'}
                              </button>
                              <button
                                className="p-2 rounded-lg hover:bg-red-50"
                                onClick={() => setTasks((prev) => prev.filter((x) => x.id !== t.id))}
                                title="Delete"
                              >
                                <Trash2 className="h-4 w-4 text-red-500" />
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="overflow-auto">
                      <table className="min-w-full text-sm">
                        <thead>
                          <tr className="text-left border-b bg-[#F9F9F9]">
                            <th className="p-2">Task</th>
                            <th className="p-2 w-32">Owner</th>
                            <th className="p-2 w-32">Deadline</th>
                            <th className="p-2 w-24">Confidence</th>
                            <th className="p-2 w-20">Copy</th>
                            <th className="p-2 w-12"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {table.map((t) => (
                            <tr key={t.id} className="border-b hover:bg-gray-50">
                              <td className="p-2">
                                <input
                                  className="w-full border rounded-lg px-2 py-1 text-[15px] font-medium"
                                  value={t.task}
                                  onChange={(e) => setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, task: e.target.value } : x)))}
                                />
                                {t.source && (
                                  <div className="text-[10px] text-gray-400 mt-1 line-clamp-2">src: {t.source}</div>
                                )}
                              </td>
                              <td className="p-2">
                                <input
                                  className="w-full border rounded-lg px-2 py-1"
                                  value={t.owner}
                                  onChange={(e) => setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, owner: e.target.value } : x)))}
                                  placeholder="TBD"
                                />
                              </td>
                              <td className="p-2">
                                <input
                                  className="w-full border rounded-lg px-2 py-1"
                                  value={t.deadline || ""}
                                  onChange={(e) => setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, deadline: e.target.value } : x)))}
                                  placeholder="e.g. Aug 24"
                                />
                              </td>
                              <td className="p-2">
                                <div className="w-full flex items-center gap-2" title={`${Math.round(t.confidence * 100)}% — ${confidenceMeta(t.confidence).label}`}>
                                  <div className="h-2 bg-gray-200 rounded w-full">
                                    <div className={`h-2 rounded ${confidenceMeta(t.confidence).bar}`} style={{ width: `${Math.round(t.confidence * 100)}%` }} />
                                  </div>
                                  <span className={`text-xs w-10 text-right ${confidenceMeta(t.confidence).text}`}>{Math.round(t.confidence * 100)}%</span>
                                </div>
                              </td>
                              <td className="p-2">
                                <button
                                  className={`px-2 py-1 min-h-9 rounded-lg border text-xs flex items-center gap-1 ${copiedRowId === t.id ? 'bg-green-50 border-green-300' : 'hover:bg-gray-50'}`}
                                  onClick={() => handleCopyRow(t)}
                                >
                                  <Copy className="h-3 w-3" /> {copiedRowId === t.id ? "Copied" : "Copy"}
                                </button>
                              </td>
                              <td className="p-2">
                                <button
                                  className="p-1 rounded-lg hover:bg-red-50"
                                  onClick={() => setTasks((prev) => prev.filter((x) => x.id !== t.id))}
                                  title="Delete"
                                >
                                  <Trash2 className="h-4 w-4 text-red-500" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </div>
            </div>
          </motion.div>
        </section>
      </main>

      {/* Footer – compact pill centered */}
      <footer className="fixed bottom-2 sm:bottom-4 left-1/2 -translate-x-1/2 z-20">
        <div className="px-4 py-2 rounded-full border bg-white/95 sm:backdrop-blur supports-[backdrop-filter]:bg-white/80 shadow-sm text-xs text-[#111] text-center">
          Built by <b>CryptoL3o</b> <span className="text-[#00FF85]">❤️</span> Using <a href="https://www.sentient.xyz/" target="_blank" rel="noreferrer" className="underline decoration-[#00FF85] underline-offset-2 hover:opacity-80"><b>Sentient AGI</b></a>
        </div>
      </footer>
    </div>
  );
}
