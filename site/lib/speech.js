// Turns browser speech-recognition results into text. Pure.

// results: [{ transcript, isFinal }] in order. Android Chrome sometimes repeats a final result as the start of the next
// one ("my name", "my name is Sita"); the longer one replaces the shorter.
export function speechTranscript(results) {
  const finals = [];
  const interims = [];
  for (const r of Array.isArray(results) ? results : []) {
    const t = String((r && r.transcript) || "").replace(/\s+/g, " ").trim();
    if (t === "") continue;
    if (r.isFinal) {
      const prev = finals[finals.length - 1];
      if (prev !== undefined && t.toLowerCase().startsWith(prev.toLowerCase())) finals[finals.length - 1] = t;
      else finals.push(t);
    } else {
      interims.push(t);
    }
  }
  return { final: finals.join(" "), interim: interims.join(" ") };
}

// Text already in the box, then the spoken text on a new line.
export function joinSpoken(base, spoken) {
  const b = String(base || "").replace(/\s+$/, "");
  const s = String(spoken || "").trim();
  if (s === "") return b;
  return b === "" ? s : b + "\n" + s;
}
