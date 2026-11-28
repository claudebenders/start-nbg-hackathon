// AI reading, pure part: builds the request for Google Gemini and cleans up the answer.
// No DOM, no fetch, no clock. The network part is in gemini.js.
import { cleanPhone, isMobilePhone, normalizeDuration, matchCourseName, isEmailAddress } from "./parser.js";

export const AI_MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest"];
export const AI_FIELDS = ["fullName", "phone", "email", "address", "duration", "trainingType", "remarks", "transcript", "unsure"];
const UNSURE_FIELDS = ["fullName", "phone", "email", "address", "duration", "trainingType", "remarks"];

const RULES = [
  "You read messages (direct messages, comments, call notes) sent to a nursing-training business in Nepal.",
  "The messages mix English, romanised Nepali and Nepali in Devanagari script.",
  "Extract ONLY what the person states. Never invent or guess. If something is not stated, return an empty string for it.",
  "Ignore app interface text: times, dates, \"Seen\", \"Reply\", \"Active now\", likes, and the business owner's own messages.",
  "fullName: the enquirer's name as written.",
  "phone: the enquirer's phone number as written.",
  "email: the enquirer's email address as written.",
  "trainingType: EXACTLY one of the provided course names, or an empty string. If no courses are provided, always return an empty string.",
  "duration: the length of training they want, as stated.",
  "address: where they live or are from.",
  "remarks: any other useful details, kept short (for example where they found the business such as TikTok or Instagram, a preferred start date, questions they asked).",
  "transcript: the full chat text you read, in order, enquirer and owner lines, without interface text. For text input it may be the input tidied.",
  "unsure: the names of the fields you are not confident about.",
].join("\n");

function usableCourses(courses) {
  return (Array.isArray(courses) ? courses : [])
    .filter((c) => c && typeof c.name === "string" && c.name.trim() !== "")
    .map((c) => ({
      name: c.name.trim(),
      keywords: (Array.isArray(c.keywords) ? c.keywords : []).filter((k) => typeof k === "string" && k.trim() !== "").map((k) => k.trim()),
    }));
}

function coursesBlock(courses) {
  const list = usableCourses(courses);
  if (list.length === 0) return "Courses: none are defined, so trainingType must always be an empty string.";
  return "Courses (trainingType must be exactly one of these names, or an empty string):\n" +
    list.map((c) => `- ${c.name}` + (c.keywords.length > 0 ? ` (keywords: ${c.keywords.join(", ")})` : "")).join("\n");
}

export function buildGeminiRequest({ text = "", images = [], courses = [] } = {}) {
  const body = typeof text === "string" ? text : "";
  const pics = Array.isArray(images) ? images : [];
  if (body.trim() === "" && pics.length === 0) throw new Error("nothing to read");
  const first = coursesBlock(courses) + (body.trim() !== "" ? "\n\nMessage:\n" + body : "");
  const parts = [{ text: first }];
  for (const img of pics) parts.push({ inlineData: { mimeType: img.mimeType, data: img.data } });
  const string = { type: "STRING" };
  const properties = {};
  for (const f of AI_FIELDS) properties[f] = string;
  properties.unsure = { type: "ARRAY", items: { type: "STRING", enum: UNSURE_FIELDS } };
  return {
    systemInstruction: { parts: [{ text: RULES }] },
    contents: [{ role: "user", parts }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseSchema: { type: "OBJECT", properties, required: [...AI_FIELDS] },
    },
  };
}

// A small description of a request, so cases do not have to pin the whole prompt text.
export function geminiRequestSummary(input) {
  let req;
  try {
    req = buildGeminiRequest(input || {});
  } catch (e) {
    return { error: e.message };
  }
  const parts = req.contents[0].parts;
  const first = parts[0].text;
  const names = usableCourses(input && input.courses).map((c) => c.name);
  const schema = req.generationConfig.responseSchema;
  return {
    partsKinds: parts.map((p) => (p.inlineData ? "image" : "text")),
    mimeTypes: parts.filter((p) => p.inlineData).map((p) => p.inlineData.mimeType),
    courseNamesInPrompt: names.length > 0 && names.every((n) => first.includes(n)),
    noCoursesStated: names.length === 0 && first.includes("none are defined"),
    messageInPrompt: first.includes("Message:\n"),
    schemaRequired: schema.required,
    unsureEnum: schema.properties.unsure.items.enum,
    temperature: req.generationConfig.temperature,
    responseMimeType: req.generationConfig.responseMimeType,
  };
}

export function parseGeminiResponse(json) {
  const j = json && typeof json === "object" ? json : {};
  const candidates = Array.isArray(j.candidates) ? j.candidates : [];
  if (j.promptFeedback && j.promptFeedback.blockReason) return { ok: false, error: "blocked" };
  const cand = candidates[0];
  if (!cand) return { ok: false, error: "empty" };
  if (cand.finishReason === "MAX_TOKENS") return { ok: false, error: "cut-off" };
  const parts = cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
  const text = parts.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("").trim();
  if (text === "") return { ok: false, error: "empty" };
  let data;
  try {
    data = JSON.parse(text);
  } catch (_) {
    return { ok: false, error: "bad-json" };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "bad-json" };
  return { ok: true, data, model: typeof j.modelVersion === "string" ? j.modelVersion : "" };
}

export function classifyHttpError(status, body) {
  const text = typeof body === "string" ? body : body == null ? "" : JSON.stringify(body);
  if (status === 401 || status === 403) return "bad-key";
  if (status === 400 && /API_KEY_INVALID|API key not valid/i.test(text)) return "bad-key";
  if (status === 429) return "quota";
  if ([500, 502, 503, 504].includes(status)) return "busy";
  if (status >= 400 && status < 500) return "bad-request";
  return "unknown";
}

const clean = (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

function cleanTranscript(v) {
  if (typeof v !== "string") return "";
  return v.replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter((l) => l !== "").join("\n");
}

function titleCaseLatin(name) {
  if (name === "" || /[ऀ-ॿ]/.test(name) || !/[A-Za-z]/.test(name)) return name;
  if (name !== name.toLowerCase() && name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

export function normalizeAiResult(data, { courses = [] } = {}) {
  const d = data && typeof data === "object" ? data : {};
  const unsure = new Set(
    (Array.isArray(d.unsure) ? d.unsure : []).filter((f) => typeof f === "string" && UNSURE_FIELDS.includes(f)),
  );
  const extra = [];

  const fullName = titleCaseLatin(clean(d.fullName));
  if (fullName === "") unsure.add("fullName");

  let phone = "";
  const rawPhone = clean(d.phone);
  if (rawPhone !== "") {
    const digits = cleanPhone(rawPhone);
    if (/^\d+$/.test(digits)) {
      phone = digits;
      if (!isMobilePhone(digits)) unsure.add("phone");
    } else {
      phone = rawPhone;
      unsure.add("phone");
    }
  }

  let email = "";
  const rawEmail = clean(d.email);
  if (rawEmail !== "") {
    if (isEmailAddress(rawEmail)) email = rawEmail.toLowerCase();
    else { unsure.add("email"); extra.push(rawEmail); }
  }

  let duration = "";
  const rawDuration = clean(d.duration);
  if (rawDuration !== "") {
    duration = normalizeDuration(rawDuration);
    if (duration === "") { duration = rawDuration; unsure.add("duration"); }
  }

  let trainingType = "";
  const rawCourse = clean(d.trainingType);
  if (rawCourse !== "") {
    const list = usableCourses(courses);
    const exact = list.find((c) => c.name.toLowerCase() === rawCourse.toLowerCase());
    trainingType = exact ? exact.name : matchCourseName(rawCourse, list);
    if (trainingType === "") {
      unsure.add("trainingType");
      extra.push(`Course mentioned: ${rawCourse}`);
    }
  }

  const remarks = [clean(d.remarks), ...extra].filter((x) => x !== "").join("; ");

  return {
    fullName, phone, email,
    address: clean(d.address),
    duration, trainingType,
    status: "inquired",
    remarks,
    unsure: UNSURE_FIELDS.filter((f) => unsure.has(f)),
    transcript: cleanTranscript(d.transcript),
  };
}
