// file: site/lib/parser.js
// Rule-based registration parser. Pure: no DOM, no clock.

const LETTER = "A-Za-z\\u0900-\\u0963\\u0971-\\u097F\\u200C\\u200D";
const DEV = "\\u0900-\\u0963\\u0971-\\u097F\\u200C\\u200D";
const LEFT = `(?<![${LETTER}0-9])`;
const RIGHT = `(?![${LETTER}])`;

const FILLER = new Set([
  // English
  "hi", "hello", "hey", "dear", "sir", "madam", "maam", "ma'am", "mam", "miss", "please", "pls", "plz",
  "thanks", "thank", "thankyou", "you", "ok", "okay", "my", "is", "am", "i", "i'm", "im", "me", "the",
  "a", "an", "and", "to", "of", "for", "in", "on", "at", "from", "with", "this", "it",
  "name", "full", "address", "phone", "mobile", "cell", "contact", "number", "email", "e-mail", "mail", "id",
  "course", "training", "class", "duration", "type",
  // Romanised Nepali
  "namaste", "namaskar", "namaskaar", "dhanyabad", "dhanyawad", "dhanyabaad", "didi", "dai", "daju", "bahini",
  "ji", "hajur", "mero", "ma", "malai", "ho", "hu", "hun", "chu", "chhu", "cha", "chha", "ko", "ka", "ki",
  "ra", "ni", "nai", "ta", "pani", "chai", "chahi", "naam", "nam", "thegana", "thegaana", "nambar",
  "bata", "baata", "kors", "talim", "taalim",
  // Devanagari
  "नमस्ते", "नमस्कार", "धन्यवाद", "दिदी", "दिदि", "दाइ", "दाजु", "बहिनी", "जी", "हजुर", "मेरो", "म", "मलाई",
  "हो", "हुँ", "हुं", "हु", "छु", "छ", "को", "का", "की", "र", "नि", "नै", "त", "पनि", "चाहिँ", "चाहिं",
  "नाम", "ठेगाना", "फोन", "नम्बर", "नं", "बाट", "कोर्स", "तालिम", "इमेल", "ईमेल", "मा",
]);

const PLATFORMS = new Set(["tiktok", "instagram", "insta", "facebook", "fb", "messenger", "whatsapp", "viber", "youtube", "google"]);

const EDGE = /^[\s.,:;!?"'()[\]{}…।॥\-–—*_~•]+|[\s.,:;!?"'()[\]{}…।॥\-–—*_~•]+$/g;

function cleanWord(word) {
  return String(word).replace(EDGE, "").toLowerCase();
}
function isFiller(word) {
  const w = cleanWord(word);
  return w === "" || FILLER.has(w);
}

export function toLatinDigits(text) {
  return String(text).replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
}

// Cleans any phone number: Latin digits, no separators, no +977 / 00977 / 977 prefix.
export function cleanPhone(raw) {
  let digits = toLatinDigits(raw == null ? "" : raw).replace(/\D/g, "");
  if (digits.startsWith("00977") && digits.length === 15) digits = digits.slice(5);
  else if (digits.startsWith("977") && digits.length === 13) digits = digits.slice(3);
  return digits;
}

export function isMobilePhone(value) {
  return /^9\d{9}$/.test(cleanPhone(value));
}

// Kept for callers that only want a normal mobile number.
export function normalizePhone(raw) {
  const digits = cleanPhone(raw);
  return /^9\d{9}$/.test(digits) ? digits : "";
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMAIL_WHOLE_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

export function isEmailAddress(text) {
  return EMAIL_WHOLE_RE.test(String(text == null ? "" : text));
}
const PHONE_RE = /(?<![\d+])(?:\(?\+?(?:00)?977\)?[ \t.-]*)?9(?:[ \t.-]?\d){9}(?!\d)/g;
const ANY_PHONE_RE = /(?<![\d+])(?:\(?\+?(?:00)?977\)?[ \t.-]*)?\d(?:[ \t.-]?\d){5,14}(?!\d)/g;
const LONG_DIGITS_RE = /\d(?:[ \t.-]?\d){6,}/;

const PARTICLE = "(?:[ \\t]+(?:is|chai|chahi|चाहिँ|चाहिं))?";
const NAME_RE = new RegExp(
  `${LEFT}(?:(?:my|mero|मेरो)[ \\t]+)?(?:(?:full|pura|पुरा|पूरा)[ \\t]+)?(?:name|naam|nam|नाम)${RIGHT}` +
    `${PARTICLE}[ \\t]*[:：=\\-–]?[ \\t]*(?:\\n[ \\t]*)?([${LETTER}][^\\n,;|।॥.!?:0-9@()]{0,59})`,
  "gi",
);
const ADDRESS_LABEL = "(?:address|addr|adress|thegana|thegaana|ठेगाना)";
const ADDRESS_COLON_RE = new RegExp(
  `${LEFT}${ADDRESS_LABEL}${RIGHT}${PARTICLE}[ \\t]*[:：=\\-–][ \\t]*(?:\\n[ \\t]*)?([^\\n]{1,80})`,
  "gi",
);
const ADDRESS_PLAIN_RE = new RegExp(
  `${LEFT}${ADDRESS_LABEL}${RIGHT}${PARTICLE}[ \\t]+([${LETTER}][^\\n,;|।॥.!?:@()]{0,59})`,
  "gi",
);
const BATA_LATIN_RE = new RegExp(`${LEFT}((?:[A-Za-z]+[ \\t]+)?[A-Za-z]+)[ \\t]+(?:bata|baata)${RIGHT}`, "gi");
const BATA_DEV_RE = new RegExp(`(?<![${LETTER}0-9])((?:[${DEV}]+[ \\t]+)?[${DEV}]+?)[ \\t]*बाट${RIGHT}`, "g");
const FROM_RE = new RegExp(`${LEFT}from[ \\t]+([A-Za-z]+(?:[ \\t]+[A-Za-z]+)?)${RIGHT}`, "gi");

const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12,
  ek: 1, dui: 2, tin: 3, char: 4, chaar: 4, panch: 5, paanch: 5, chha: 6, saat: 7, aath: 8, nau: 9, das: 10,
  "एक": 1, "दुई": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छ": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "दश": 10,
};
const UNIT_WORDS = {
  month: ["months", "month", "mnths", "mnth", "mahinaa", "mahina", "mahine", "maina", "महिना", "महिने", "मैना"],
  week: ["weeks", "week", "wks", "wk", "haptaa", "hapta", "hafta", "हप्ता", "साता"],
  day: ["days", "day", "din", "दिन"],
  year: ["years", "year", "yrs", "yr", "barsha", "barsa", "barsh", "saal", "वर्ष", "बर्ष", "साल"],
};
const UNIT_OF = {};
for (const [unit, words] of Object.entries(UNIT_WORDS)) for (const w of words) UNIT_OF[w] = unit;
const NUM_ALT = ["\\d{1,2}", ...Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length)].join("|");
const UNIT_ALT = Object.keys(UNIT_OF).sort((a, b) => b.length - a.length).join("|");
const DURATION_RE = new RegExp(
  `(?<![${LETTER}0-9.])(?:(\\d{1,2})[ \\t]*(?:-|–|to)[ \\t]*)?(${NUM_ALT})[ \\t]*-?[ \\t]*(${UNIT_ALT})(?:ko|ka|को|का)?${RIGHT}`,
  "gi",
);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Replace text[start,end) with newlines so later rules cannot reuse it.
function mask(state, start, end) {
  state.text = state.text.slice(0, start) + "\n".repeat(end - start) + state.text.slice(end);
}

// Walks the words of a captured value until the first filler word.
// Returns the kept words (at most max), and the offset just after the last kept word.
function takeWords(capture, max) {
  const words = [];
  let end = 0;
  const re = /\S+/g;
  let m;
  while ((m = re.exec(capture)) !== null) {
    if (isFiller(m[0])) break;
    if (words.length === max) return { words, end, tooMany: true };
    words.push(m[0].replace(EDGE, ""));
    end = m.index + m[0].length;
  }
  return { words, end, tooMany: false };
}

function capitalise(word) {
  return /^[a-z]/.test(word) ? word[0].toUpperCase() + word.slice(1) : word;
}

function findEmail(state, unsure) {
  const found = [...state.text.matchAll(EMAIL_RE)];
  if (found.length === 0) return "";
  const distinct = new Set(found.map((m) => m[0].toLowerCase()));
  if (distinct.size > 1) unsure.add("email");
  const first = found[0];
  mask(state, first.index, first.index + first[0].length);
  return first[0].toLowerCase();
}

function findPhone(state, unsure) {
  let found = [...state.text.matchAll(PHONE_RE)];
  if (found.length === 0) {
    found = [...state.text.matchAll(ANY_PHONE_RE)].filter((m) => {
      const n = cleanPhone(m[0]).length;
      return n >= 6 && n <= 15 && !/^\d{4}[ .-]\d{1,2}[ .-]\d{1,2}$/.test(m[0].trim());
    });
    if (found.length === 0) return "";
    const first = found[0];
    mask(state, first.index, first.index + first[0].length);
    unsure.add("phone");
    return cleanPhone(first[0]);
  }
  const distinct = new Set(found.map((m) => cleanPhone(m[0])));
  if (distinct.size > 1) unsure.add("phone");
  const first = found[0];
  mask(state, first.index, first.index + first[0].length);
  return cleanPhone(first[0]);
}

function findCourse(state, courses, unsure) {
  const hits = [];
  (Array.isArray(courses) ? courses : []).forEach((course, index) => {
    if (!course || typeof course.name !== "string" || course.name.trim() === "") return;
    const terms = [course.name, ...(Array.isArray(course.keywords) ? course.keywords : [])]
      .filter((t) => typeof t === "string" && t.trim() !== "")
      .map((t) => t.trim().normalize("NFC"));
    const spans = [];
    for (const term of terms) {
      const body = term.split(/\s+/).map(escapeRegExp).join("[\\s\\-]+");
      const right = /[A-Za-z0-9]$/.test(term) ? "s?(?![A-Za-z0-9])" : "";
      const re = new RegExp(`(?<![${LETTER}0-9])${body}${right}`, "gi");
      for (const m of state.text.matchAll(re)) spans.push({ start: m.index, end: m.index + m[0].length });
    }
    if (spans.length > 0) {
      const first = Math.min(...spans.map((s) => s.start));
      const longest = Math.max(...spans.filter((s) => s.start === first).map((s) => s.end - s.start));
      hits.push({ course, index, first, longest, spans });
    }
  });
  if (hits.length === 0) return "";
  if (hits.length > 1) unsure.add("trainingType");
  hits.sort((a, b) => a.first - b.first || b.longest - a.longest || a.index - b.index);
  for (const s of hits[0].spans) mask(state, s.start, s.end);
  return hits[0].course.name.trim();
}

function scanDurations(text) {
  const found = [];
  for (const m of text.matchAll(DURATION_RE)) {
    const unit = UNIT_OF[m[3].toLowerCase()];
    const numText = m[2].toLowerCase();
    const n = /^\d+$/.test(numText) ? Number(numText) : NUMBER_WORDS[numText];
    if (!unit || !n) continue;
    let value;
    if (m[1] !== undefined) {
      const from = Number(m[1]);
      if (!/^\d+$/.test(numText) || from < 1 || from >= n) continue;
      value = `${from}-${n} ${unit}s`;
    } else {
      value = `${n} ${unit}${n === 1 ? "" : "s"}`;
    }
    found.push({ value, start: m.index, end: m.index + m[0].length });
  }
  return found;
}

// The canonical duration ("3 months", "2-3 weeks") for a short piece of text, or "" if the
// duration rules cannot read it. Same rules parseRegistration uses.
export function normalizeDuration(text) {
  const source = toLatinDigits(String(text == null ? "" : text).normalize("NFC")).replace(/\r\n?/g, "\n").replace(/[  ]/g, " ");
  const found = scanDurations(source);
  return found.length > 0 ? found[0].value : "";
}

// The course (by name) that the course matcher finds in a short piece of text, or "".
export function matchCourseName(text, courses) {
  const state = { text: toLatinDigits(String(text == null ? "" : text).normalize("NFC")) };
  return findCourse(state, courses, new Set());
}

function findDuration(state, unsure) {
  const found = scanDurations(state.text);
  if (found.length === 0) return "";
  if (new Set(found.map((f) => f.value)).size > 1) unsure.add("duration");
  mask(state, found[0].start, found[0].end);
  return found[0].value;
}

function findName(state, unsure) {
  for (const m of state.text.matchAll(NAME_RE)) {
    const capture = m[1];
    const { words, end, tooMany } = takeWords(capture, 4);
    if (words.length === 0) continue;
    if (tooMany) unsure.add("fullName");
    const captureStart = m.index + m[0].length - capture.length;
    mask(state, m.index, captureStart + end);
    return words.map(capitalise).join(" ");
  }
  unsure.add("fullName");
  return "";
}

function wordsAfterLastFiller(text) {
  const words = text.trim().split(/[ \t]+/);
  let lastFiller = -1;
  words.forEach((w, i) => { if (isFiller(w)) lastFiller = i; });
  return words.slice(lastFiller + 1);
}

function findAddress(state, unsure) {
  for (const m of state.text.matchAll(ADDRESS_COLON_RE)) {
    const value = m[1].replace(EDGE, "");
    if (value === "") continue;
    mask(state, m.index, m.index + m[0].length);
    return value;
  }
  for (const m of state.text.matchAll(ADDRESS_PLAIN_RE)) {
    const { words, end } = takeWords(m[1], 4);
    if (words.length === 0) continue;
    const captureStart = m.index + m[0].length - m[1].length;
    mask(state, m.index, captureStart + end);
    return words.join(" ");
  }
  const bata = [...state.text.matchAll(BATA_LATIN_RE), ...state.text.matchAll(BATA_DEV_RE)].sort((a, b) => a.index - b.index);
  for (const m of bata) {
    const words = wordsAfterLastFiller(m[1]);
    if (words.length === 0 || words.some((w) => PLATFORMS.has(cleanWord(w)))) continue;
    mask(state, m.index, m.index + m[0].length);
    return words.join(" ");
  }
  for (const m of state.text.matchAll(FROM_RE)) {
    const { words, end } = takeWords(m[1], 2);
    if (words.length === 0 || words.some((w) => PLATFORMS.has(cleanWord(w)))) continue;
    const captureStart = m.index + m[0].length - m[1].length;
    mask(state, m.index, captureStart + end);
    unsure.add("address");
    return words.join(" ");
  }
  return "";
}

function leftoverRemarks(text) {
  const pieces = [];
  for (const raw of text.split(/[\n,;|।॥!?]+|\.(?=\s|$)/)) {
    const words = raw.trim().split(/\s+/).filter((w) => w !== "");
    while (words.length > 0 && isFiller(words[0])) words.shift();
    while (words.length > 0 && isFiller(words[words.length - 1])) words.pop();
    const piece = words.join(" ").replace(EDGE, "");
    if (/[\p{L}\p{N}]/u.test(piece)) pieces.push(piece);
  }
  return pieces.join("; ");
}

const FIELD_ORDER = ["fullName", "phone", "email", "address", "duration", "trainingType"];

export function parseRegistration(text, { courses = [] } = {}) {
  const source = typeof text === "string" ? text : "";
  const state = {
    text: toLatinDigits(source.normalize("NFC")).replace(/\r\n?/g, "\n").replace(/[  ]/g, " "),
  };
  const unsure = new Set();
  const email = findEmail(state, unsure);
  const phone = findPhone(state, unsure);
  const trainingType = findCourse(state, courses, unsure);
  const duration = findDuration(state, unsure);
  const fullName = findName(state, unsure);
  const address = findAddress(state, unsure);
  if (phone === "" && LONG_DIGITS_RE.test(state.text)) unsure.add("phone");
  const remarks = leftoverRemarks(state.text);
  return {
    fullName, phone, email, address, duration, trainingType,
    status: "inquired",
    remarks,
    unsure: FIELD_ORDER.filter((f) => unsure.has(f)),
  };
}

const TIME = "(?:[01]?\\d|2[0-3])[:.][0-5]\\d(?:[ \\t]?[AaPp]\\.?[Mm]\\.?)?";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = `(?:\\d{1,2}[ \\t]+${MONTH}(?:,?[ \\t]+\\d{4})?|${MONTH}[ \\t]+\\d{1,2}(?:,?[ \\t]+\\d{4})?|\\d{1,2}[/.-]\\d{1,2}[/.-](?:\\d{4}|\\d{2}))`;
const TIME_LINE_RE = new RegExp(
  `^(?:(?:(?:today|yesterday|mon|tue|wed|thu|fri|sat|sun)[a-z]*|${DATE}),?[ \\t]+(?:at[ \\t]+)?)?${TIME}$`, "i");
const DATE_LINE_RE = new RegExp(`^(?:today|yesterday|${DATE})$`, "i");
const TRAILING_TIME_RE = new RegExp(`[ \\t]+${TIME}$`);
const NOISE_LINE_RE = /^(?:seen|delivered|sent|read)(?:[ \t]+(?:just now|by .*|at .*|\d.*))?$|^(?:liked|loved) a message$|^.*reacted .* to (?:your|a|their) message$|^(?:you )?replied to (?:you|them|yourself)$|^.* replied to you$|^typing\.*$|^active now$/i;
const RELATIVE = "(?:\\d{1,2}[ \\t]?[hdw]|\\d{1,2}[ \\t]?(?:[smhdwy]|mins?|minutes?|hrs?|hours?|days?|weeks?|months?|years?)[ \\t]+ago|just now)";
const CHROME_WORD = "(?:reply|like|translate|see translation|view translation|view profile|view(?:[ \\t]+\\d{1,3})?(?:[ \\t]+more)?[ \\t]+repl(?:y|ies)|hide repl(?:y|ies))";
const SEP = "[ \\t]*[·•|]?[ \\t]*";
const CHROME_LINE_RE = new RegExp(
  `^(?:${RELATIVE}|seen[ \\t]+(?:today|yesterday)|active[ \\t]+(?:today|yesterday|${RELATIVE}))$` +
    `|^(?:(?:${RELATIVE}|\\d{1,2}-\\d{1,2})${SEP})?${CHROME_WORD}(?:${SEP}(?:${CHROME_WORD}|\\d{1,6}))*$` +
    `|^(?:send |write a |type a |add a )?(?:message|comment)[ \\t]*(?:\\.{2,}|…)$` +
    `|end-to-end encrypted`,
  "i",
);
const EMOJI_ONLY_RE = /^[\p{Extended_Pictographic}‍️\s]+$/u;

export function tidyChatText(text) {
  const lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
  const kept = [];
  for (const rawLine of lines) {
    let line = rawLine.trim();
    const latin = toLatinDigits(line);
    if (line === "" || TIME_LINE_RE.test(latin) || DATE_LINE_RE.test(latin) || NOISE_LINE_RE.test(latin) ||
        CHROME_LINE_RE.test(latin) || EMOJI_ONLY_RE.test(line)) continue;
    const trailing = TRAILING_TIME_RE.exec(latin);
    if (trailing) line = line.slice(0, trailing.index).trim();
    if (line === "") continue;
    const previous = kept[kept.length - 1];
    if (previous !== undefined && /^[a-z]/.test(line) && !/[.!?।:]$/.test(previous)) {
      kept[kept.length - 1] = `${previous} ${line}`;
    } else {
      kept.push(line);
    }
  }
  return kept.join("\n");
}

const sameLine = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function joinScreenshotTexts(texts) {
  const pages = (Array.isArray(texts) ? texts : [])
    .map((t) => tidyChatText(t))
    .filter((t) => t !== "")
    .map((t) => t.split("\n"));
  const out = [];
  for (const page of pages) {
    let drop = 0;
    search:
    for (let skip = 0; skip <= 1 && out.length > 0; skip += 1) {
      for (let k = Math.min(out.length, page.length - skip); k >= 1; k -= 1) {
        const tail = out.slice(out.length - k).map(sameLine);
        const head = page.slice(skip, skip + k).map(sameLine);
        if (tail.every((line, i) => line === head[i]) && tail.join("").replace(/ /g, "").length >= 8) {
          drop = skip + k;
          break search;
        }
      }
    }
    out.push(...page.slice(drop));
  }
  return tidyChatText(out.join("\n"));
}
