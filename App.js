import React, { useState, useRef, useEffect } from 'react';
import { View, StyleSheet, Animated, Text, TextInput, Button, ScrollView, Keyboard, Platform, TouchableOpacity } from 'react-native';
import VideoBackground from './components/Jarvis/VideoBackground';
import * as Speech from 'expo-speech';
import AsyncStorage from '@react-native-async-storage/async-storage';

/* ===============================
   CONFIG
================================= */
const USE_OLLAMA     = true;
const USE_STREAMING  = true; // try real streaming first
const OLLAMA_BASE = Platform.select({
  android: "http://10.0.2.2:11434", // Android emulator loopback
  ios:     "http://127.0.0.1:11434", // iOS simulator loopback
  default: "http://localhost:11434"  // Web/desktop
});
// For physical devices, replace with your machine's LAN IP, e.g. "http://192.168.1.23:11434"

const MODEL_NAME     = "qwen2:1.5b"; // fast & friendly
const MAX_TURNS      = 3;
const OLLAMA_OPTIONS = { temperature: 0.6, top_p: 0.9, num_predict: 220 };

const NEWS_PROXY_BASE = "http://localhost:3000"; // proxy.js (use LAN IP on phones)

/* ===============================
   Utilities
================================= */
const stripEmojis = (text) =>
  text.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, "");
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const sleep = (ms) => new Promise(res => setTimeout(res, ms));
// Simple autocorrect for common food words
const autocorrectFood = (text) => {
  const map = {
    salman: 'salmon',
    salamon: 'salmon',
    chiken: 'chicken',
    chkn: 'chicken',
    tomoto: 'tomato',
    patato: 'potato',
    letus: 'lettuce',
  };
  let out = text;
  for (const [wrong, right] of Object.entries(map)) {
    out = out.replace(new RegExp(`\\b${wrong}\\b`, 'gi'), right);
  }
  return out;
};

const STORAGE_KEYS = {
  CHAT: 'jarvis.chatHistory',
  NEWS: 'jarvis.lastNews',
  VOICE: 'jarvis.voiceEnabled',
};
const STORAGE_KEYS_EX = {
  TODOS: 'jarvis.todos',
  INTERESTS: 'jarvis.interests', // array of strings
};

const newId = () => Math.random().toString(36).slice(2, 10);
const todayISO = () => new Date().toISOString().slice(0,10); // YYYY-MM-DD
const parseDue = (text) => {
  // tiny parser: “tomorrow”, “at 5pm”, “18:30”
  const t = text.toLowerCase();
  const now = new Date();
  if (/\btomorrow\b/.test(t)) {
    const d = new Date(now); d.setDate(d.getDate()+1); d.setHours(9,0,0,0);
    return d.toISOString();
  }
  const m = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/);
  if (m) {
    let h = parseInt(m[1],10), min = m[2]?parseInt(m[2],10):0;
    const ap = m[3];
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    const d = new Date(now); d.setHours(h, min, 0, 0);
    return d.toISOString();
  }
  const d = new Date(now); d.setHours(18,0,0,0);
  return d.toISOString();
};

/* ===== persistence helpers ===== */
async function saveState({ chatHistory, lastNews, voiceEnabled }) {
  try {
    if (chatHistory) await AsyncStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify(chatHistory));
    if (lastNews)    await AsyncStorage.setItem(STORAGE_KEYS.NEWS, JSON.stringify(lastNews));
    if (voiceEnabled !== undefined) await AsyncStorage.setItem(STORAGE_KEYS.VOICE, JSON.stringify(voiceEnabled));
  } catch {}
}
async function loadState() {
  try {
    const [c, n, v] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEYS.CHAT),
      AsyncStorage.getItem(STORAGE_KEYS.NEWS),
      AsyncStorage.getItem(STORAGE_KEYS.VOICE),
    ]);
    return {
      chatHistory: c ? JSON.parse(c) : null,
      lastNews:    n ? JSON.parse(n) : null,
      voiceEnabled: v !== null ? JSON.parse(v) : true,
    };
  } catch {
    return { chatHistory: null, lastNews: null, voiceEnabled: true };
  }
}
async function loadTodos() {
  try { const raw = await AsyncStorage.getItem(STORAGE_KEYS_EX.TODOS); return raw ? JSON.parse(raw) : []; }
  catch { return []; }
}
async function saveTodos(todos) {
  try { await AsyncStorage.setItem(STORAGE_KEYS_EX.TODOS, JSON.stringify(todos)); } catch {}
}
async function loadInterests() {
  try { const raw = await AsyncStorage.getItem(STORAGE_KEYS_EX.INTERESTS); return raw ? JSON.parse(raw) : []; }
  catch { return []; }
}
async function saveInterests(arr) {
  try { await AsyncStorage.setItem(STORAGE_KEYS_EX.INTERESTS, JSON.stringify(arr)); } catch {}
}

/* ===============================
   Tone detection + voice style
================================= */
const detectTone = (text) => {
  const t = text.toLowerCase();
  if (/!{2,}|so excited|can't wait|omg|yay|awesome|amazing/.test(t)) return "excited";
  if (/asap|urgent|now|immediately|right away|emergency|pls help/.test(t) || /!$/.test(t)) return "urgent";
  if (/(angry|mad|furious|annoyed|frustrated|hate|wtf)/.test(t) || /[A-Z]{4,}/.test(text)) return "angry";
  if (/(stress|stressed|anxious|overwhelmed|panic|worried|pressure)/.test(t)) return "stressed";
  if (/(sad|down|upset|depressed|lonely|miss|cry|tired|exhausted|burnt|burned out)/.test(t)) return "sad";
  if (/(confused|don'?t get|don'?t understand|what is|how do i|idk|\?{2,})/.test(t)) return "confused";
  return "casual";
};
const voiceStyleForTone = (tone) => {
  switch (tone) {
    case "excited":  return { pitch: 1.15, rate: 1.02 };
    case "urgent":   return { pitch: 1.05, rate: 1.10 };
    case "angry":    return { pitch: 0.95, rate: 1.05 };
    case "stressed": return { pitch: 0.98, rate: 0.98 };
    case "sad":      return { pitch: 0.90, rate: 0.95 };
    case "confused": return { pitch: 1.00, rate: 0.98 };
    default:         return { pitch: 1.00, rate: 1.00 };
  }
};

/* ===============================
   Refusal guard (educational redirect)
================================= */
const looksLikeRefusal = (text) =>
  /i\s+can('?|no)t\s+provide|cannot\s+assist|can'?t\s+help|i\s+am\s+unable\s+to/i.test(text);
const educationalEyeOutline = () =>
  "We can approach this as an **educational computer-vision project** (not for clinical use):\n\n"
  + "1) Scope: research/learning — no diagnostic claims.\n"
  + "2) Data: public retinal sets (DRIVE/STARE vessels; MESSIDOR/ODIR/EyePACS for DR research).\n"
  + "3) Tasks: start with classification or segmentation.\n"
  + "4) Pipeline: preprocess, subject-wise splits, transfer learning (ResNet/EfficientNet/ViT or U-Net), eval with AUC/sens/spec.\n"
  + "5) Safety: include disclaimers; no medical advice.\n"
  + "6) Next: I can outline data loader + training loop when you’re ready.\n\n"
  + "Want a short checklist or step-by-step?";

/* ===============================
   Offline fallback brain (simple)
================================= */
function generateOfflineReply(input) {
  const lower = input.toLowerCase().trim();
  const isQ = /[?]$/.test(lower) || /(who|what|when|where|why|how)\b/.test(lower);
  if (/\b(hi|hey|hello)\b/.test(lower) || /(what('?| i)?s up|sup)/.test(lower)) {
    return pick([
      "Hey, Serina! Nice to hear from you. What’s on your mind?",
      "Hi! I’m here and listening. What would you like to do first?"
    ]);
  }
  if (/(how.*you|how.*doing|how are u|how r u)/.test(lower)) {
    return pick([
      "I’m doing great — thanks for asking! How are *you* feeling?",
      "All systems good 😊 What’s your vibe — chill, focused, or exploratory?"
    ]);
  }
  if (lower.includes("time")) return `It’s ${new Date().toLocaleTimeString()} right now.`;
  if (lower.includes("date") || lower.includes("day")) return `Today is ${new Date().toLocaleDateString()}.`;
  if (isQ) return "Good question. Tell me the context and goal, and I’ll tailor the answer.";
  return "Got it — tell me more so I can understand you better.";
}

/* ===============================
   Ollama helpers (chat + streaming)
================================= */
async function askOllama(messages) {
  const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL_NAME, messages, stream: false, options: OLLAMA_OPTIONS })
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data?.message?.content?.trim() || "Hmm, I didn’t get a response.";
}
async function askOllamaStream(messages, onToken) {
  const res = await fetch(`${OLLAMA_BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL_NAME, messages, stream: true, options: OLLAMA_OPTIONS })
  });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);

  const reader = res.body?.getReader ? res.body.getReader() : null;
  if (!reader) throw new Error("Streaming not supported here; falling back.");

  const decoder = new TextDecoder("utf-8");
  let full = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    const lines = chunk.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        const token = obj?.message?.content || "";
        if (token) {
          full += token;
          onToken(token, full);
        }
      } catch { /* ignore partial JSON */ }
    }
  }
  return full.trim();
}

/* ===============================
   Streaming speech helpers (+ low-latency + mute)
================================= */
const sentenceEnd = /([.!?…])(\s|$)/;
const speakState = {
  buffer: "",
  timer: null,
  tone: "casual",
  enabled: true,
  first: true,
  kickTimer: null,
};

const speakStart = (tone, enabled = true) => {
  try { Speech.stop(); } catch {}
  speakState.buffer = "";
  speakState.tone = tone;
  speakState.enabled = enabled;
  speakState.first = true;
  if (speakState.kickTimer) { clearTimeout(speakState.kickTimer); speakState.kickTimer = null; }
  if (speakState.timer) clearInterval(speakState.timer);

  // kickstart: if we have *any* text after 200ms, speak it
  speakState.kickTimer = setTimeout(() => {
    if (speakState.buffer.trim()) {
      if (speakState.enabled) Speech.speak(stripEmojis(speakState.buffer), voiceStyleForTone(speakState.tone));
      speakState.buffer = "";
      speakState.first = false;
    }
  }, 200);

  // flush every ~300ms if we have a boundary or enough chars
  speakState.timer = setInterval(() => {
    const b = speakState.buffer;
    if (!b) return;
    if (sentenceEnd.test(b) || b.length > 90) {
      if (speakState.enabled) Speech.speak(stripEmojis(b), voiceStyleForTone(speakState.tone));
      speakState.buffer = "";
      speakState.first = false;
    }
  }, 300);
};

const speakPush = (chunk) => {
  speakState.buffer += chunk;
  // if it's the very first tokens, flush as soon as we cross ~24 chars
  if (speakState.first && speakState.buffer.length > 24) {
    if (speakState.enabled) Speech.speak(stripEmojis(speakState.buffer), voiceStyleForTone(speakState.tone));
    speakState.buffer = "";
    speakState.first = false;
  }
};

const speakStop = () => {
  if (speakState.buffer.trim()) {
    if (speakState.enabled) Speech.speak(stripEmojis(speakState.buffer), voiceStyleForTone(speakState.tone));
    speakState.buffer = "";
  }
  if (speakState.timer) { clearInterval(speakState.timer); speakState.timer = null; }
  if (speakState.kickTimer) { clearTimeout(speakState.kickTimer); speakState.kickTimer = null; }
};

/* ===============================
   Tone-aware reply shaping (text)
================================= */
const tonePrefix = (tone) => {
  switch (tone) {
    case "excited":  return "Love the energy! ";
    case "urgent":   return "On it. Here’s the fastest path: ";
    case "angry":    return "I hear your frustration. Let’s fix it: ";
    case "stressed": return "We’ve got this. One step at a time: ";
    case "sad":      return "I’m here for you. ";
    case "confused": return "No worries—let’s make it clear: ";
    default:         return "";
  }
};
const shapeReplyForTone = (reply, tone) => {
  const prefix = tonePrefix(tone);
  if (tone === "urgent" || tone === "angry") {
    const parts = reply.split(/(?<=[.!?…])\s+/).slice(0, 3);
    return prefix + parts.join(" ");
  }
  if (tone === "stressed") {
    if (!/^\s*[-•\d]/m.test(reply)) {
      const parts = reply.split(/(?<=[.!?…])\s+/).slice(0, 4);
      return prefix + parts.join(" ") + "\n\nQuick steps:\n1) Breathe.\n2) Tell me the goal.\n3) I’ll outline the next actions.";
    }
  }
  return prefix + reply;
};

/* ===============================
   Progressive reveal (NON-streaming fallback)
================================= */
async function typeAndSpeak(fullText, tone, updateFn) {
  const parts = fullText.match(/[^.!?…\n]+[.!?…]?\s*/g) || [fullText];
  speakStart(tone, speakState.enabled);
  let shown = "";
  for (const s of parts) {
    shown += s;
    updateFn(shown);
    speakPush(s);
    await sleep(Math.min(1200, Math.max(150, s.length * 18)));
  }
  speakStop();
}

/* ===============================
   Live news via proxy
================================= */
async function fetchNewsHeadlines(source = 'bbc') {
  const res = await fetch(`${NEWS_PROXY_BASE}/news?src=${encodeURIComponent(source)}&limit=10`);
  if (!res.ok) throw new Error(`News HTTP ${res.status}`);
  const data = await res.json();
  const items = (data.items || []).map((x) => ({
    title: x.title || "(no title)",
    url: x.url || "",
    published: x.published || null,
  }));
  return { source: data.source, items, fetchedAt: new Date() };
}
const parseNewsSource = (text) => {
  const t = text.toLowerCase();
  if (t.includes("reuters")) return "reuters";
  if (t.includes("npr")) return "npr";
  if (t.includes("bbc")) return "bbc";
  return null;
};

/* ===============================
   Calendar
================================= */
const FlipUpCalendar = () => {
  const today = new Date();
  const dateStr = today.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  const timeStr = today.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return (
    <View style={styles.calendarContainer}>
      <Text style={styles.dateText}>{dateStr}</Text>
      <Text style={styles.timeText}>{timeStr}</Text>
    </View>
  );
};

/* ===============================
   Main App
================================= */
export default function App() {
  const [videoFinished, setVideoFinished] = useState(false);
  const [input, setInput] = useState("");
  const [conversation, setConversation] = useState([]);   // UI log (strings)
  const [chatHistory, setChatHistory] = useState([]);     // [{role, content}]
  const [isProcessing, setIsProcessing] = useState(false);
  const [newsPending, setNewsPending] = useState(false);
  const [lastNews, setLastNews] = useState(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);

  // New: Todos & interests
  const [todos, setTodos] = useState([]);
  const [interests, setInterests] = useState([]);

  const spinAnim = useRef(new Animated.Value(0)).current;
  const scrollRef = useRef(null);

  const systemPrompt = {
    role: "system",
    content:
      "You are Jarvis, Serina’s personal AI assistant. Speak warmly and naturally, always respond. "
      + "Prefer concise, helpful answers with gentle follow-ups. "
      + "When the user asks for current events or updates, say you’ll fetch live headlines and then let the app retrieve them. "
      + "For health/medical projects (e.g., eye image analysis), provide general, educational computer-vision guidance only, "
      + "with ethics & disclaimers. Do NOT give medical advice or claim clinical performance."
  };

  // mount: animations + restore memory
  useEffect(() => {
    Animated.loop(Animated.timing(spinAnim, { toValue: 1, duration: 5000, useNativeDriver: true })).start();
    (async () => {
      const restored = await loadState();
      if (restored.chatHistory?.length) setChatHistory(restored.chatHistory);
      if (restored.lastNews) setLastNews(restored.lastNews);
      if (typeof restored.voiceEnabled === 'boolean') setVoiceEnabled(restored.voiceEnabled);
      if (!restored.chatHistory?.length) setChatHistory([systemPrompt]);

      const [t, ints] = await Promise.all([loadTodos(), loadInterests()]);
      setTodos(t);
      setInterests(ints);

      const openToday = t.filter(x => x.status==='open' && (!x.dueAt || x.dueAt.slice(0,10)===todayISO()));
      if (openToday.length) {
        const intro = `You’ve got ${openToday.length} task${openToday.length>1?'s':''} for today. Say “tasks” or “check-in me” to review.`;
        setConversation(prev => [...prev, `Jarvis: ${intro}`]);
        if (voiceEnabled) Speech.speak(stripEmojis(intro), voiceStyleForTone("casual"));
      }
    })();
    return () => { try { Speech.stop(); speakStop(); } catch {} };
  }, []);
  const spin = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  const appendUI = (msg) => setConversation(prev => [...prev, msg]);
  const showTyping = () => appendUI("Jarvis: ▋");
  const updateTyping = (txt) => updateLastAssistant(txt.endsWith("▋") ? txt : `${txt} ▋`);
  const hideTyping = () => {
    setConversation(prev => {
      const copy = [...prev];
      for (let i = copy.length - 1; i >= 0; i--) {
        if (copy[i].startsWith("Jarvis:")) { copy[i] = copy[i].replace(/▋$/, ""); break; }
      }
      return copy;
    });
  };

  // Replace last "Jarvis:" line with new text
  const updateLastAssistant = (text) => {
    setConversation(prev => {
      const copy = [...prev];
      for (let i = copy.length - 1; i >= 0; i--) {
        if (copy[i].startsWith("Jarvis:")) { copy[i] = `Jarvis: ${text}`; break; }
      }
      return copy;
    });
    if (scrollRef.current) setTimeout(() => scrollRef.current.scrollToEnd({ animated: true }), 10);
  };

  const handleVideoEnd = () => {
    setVideoFinished(true);
    const greeting = "Hello Serina, Jarvis here. I’m online and ready whenever you are. We can chat, plan, or build — what sounds good?";
    appendUI(`Jarvis: ${greeting}`);
    if (voiceEnabled) Speech.speak(stripEmojis(greeting), voiceStyleForTone("casual"));
  };

  // Auto-scroll on new messages
  useEffect(() => {
    if (scrollRef.current) setTimeout(() => scrollRef.current.scrollToEnd({ animated: true }), 50);
  }, [conversation]);

  const handleSend = async () => {
    if (!input.trim() || isProcessing) return;
    setIsProcessing(true);

    const userTextRaw = input.trim();
    const userText = autocorrectFood(userTextRaw);
    const tone = detectTone(userText);
    appendUI(`You: ${userText}`);
    setInput("");
    Keyboard.dismiss();

    /* ---------- TO-DO INTENTS ---------- */
    // add: "todo buy milk at 5pm" / "add todo ..." / "remember to ..."
    if (/^(todo|add todo|remember to)\b/i.test(userText)) {
      const text = userText.replace(/^(todo|add todo|remember to)\b/i, '').trim() || 'Untitled';
      const dueAt = parseDue(userText);
      const item = { id: newId(), text, createdAt: new Date().toISOString(), dueAt, status: 'open', history: [] };
      const next = [...todos, item];
      setTodos(next); saveTodos(next);
      appendUI("Jarvis: ");
      await typeAndSpeak(`Got it. I’ll remember: “${text}”. Due ${new Date(dueAt).toLocaleString()}.`, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }

    // list: "list todos" / "show tasks" / "today's tasks" / "tasks"
    if (/^(list|show)\s+(todos|tasks)\b/i.test(userText) || /today'?s tasks/i.test(userText) || /^tasks$/i.test(userText)) {
      const todays = todos.filter(t => t.status==='open' && (!t.dueAt || t.dueAt.slice(0,10)===todayISO()));
      const lines = todays.length
        ? todays.map((t,i)=>`${i+1}. ${t.text}${t.dueAt?` — ${new Date(t.dueAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}`:''}`).join('\n')
        : "No open tasks for today.";
      appendUI("Jarvis: ");
      await typeAndSpeak(lines, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }

    // done: "done 2", "complete 3 good"
    const doneMatch = userText.match(/^(done|complete|mark)\s+(\d{1,2})(?:\s+(good|okay|bad))?$/i);
    if (doneMatch) {
      const idx = parseInt(doneMatch[2],10)-1;
      const outcome = doneMatch[3]?.toLowerCase();
      const todays = todos.filter(t => t.status==='open' && (!t.dueAt || t.dueAt.slice(0,10)===todayISO()));
      const t = todays[idx];
      if (!t) { appendUI("Jarvis: "); await typeAndSpeak("I can't find that task number.", tone, (tt)=>updateLastAssistant(tt)); setIsProcessing(false); return; }
      const next = todos.map(x => x.id===t.id ? {
        ...x, status:'done', outcome: outcome||x.outcome, history:[...(x.history||[]), {date: todayISO(), status:'done', outcome: outcome||null}]
      } : x);
      setTodos(next); saveTodos(next);
      appendUI("Jarvis: ");
      await typeAndSpeak(`Nice! Marked “${t.text}” as done${outcome?` (${outcome})`:''}.`, tone, (tt)=>updateLastAssistant(tt));
      setIsProcessing(false); return;
    }

    // snooze: "snooze 1 30m" or "snooze 2 2h"
    const snoozeMatch = userText.match(/^snooze\s+(\d{1,2})\s+(\d+)(m|h)$/i);
    if (snoozeMatch) {
      const idx = parseInt(snoozeMatch[1],10)-1, amt=parseInt(snoozeMatch[2],10), unit=snoozeMatch[3].toLowerCase();
      const todays = todos.filter(t => t.status==='open' && (!t.dueAt || t.dueAt.slice(0,10)===todayISO()));
      const t = todays[idx];
      if (!t) { appendUI("Jarvis: "); await typeAndSpeak("I can't find that task number.", tone, (tt)=>updateLastAssistant(tt)); setIsProcessing(false); return; }
      const d = new Date(t.dueAt||new Date()); d.setMinutes(d.getMinutes() + (unit==='h'?amt*60:amt));
      const next = todos.map(x => x.id===t.id ? {...x, dueAt:d.toISOString()} : x);
      setTodos(next); saveTodos(next);
      appendUI("Jarvis: "); await typeAndSpeak(`Snoozed “${t.text}” to ${d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}.`, tone, (tt)=>updateLastAssistant(tt));
      setIsProcessing(false); return;
    }

    // notes: "note 2 bring coupons"
    const noteMatch = userText.match(/^note\s+(\d{1,2})\s+(.+)/i);
    if (noteMatch) {
      const idx = parseInt(noteMatch[1],10)-1, body = noteMatch[2].trim();
      const todays = todos.filter(t => t.status==='open' && (!t.dueAt || t.dueAt.slice(0,10)===todayISO()));
      const t = todays[idx];
      if (!t) { appendUI("Jarvis: "); await typeAndSpeak("I can't find that task number.", tone, (tt)=>updateLastAssistant(tt)); setIsProcessing(false); return; }
      const next = todos.map(x => x.id===t.id ? {...x, notes: [x.notes, body].filter(Boolean).join('\n')} : x);
      setTodos(next); saveTodos(next);
      appendUI("Jarvis: "); await typeAndSpeak(`Added note to “${t.text}”.`, tone, (tt)=>updateLastAssistant(tt));
      setIsProcessing(false); return;
    }

    // check-in: "check-in me"
    if (/^check[-\s]?in( me)?$/i.test(userText)) {
      const todays = todos.filter(t => t.status==='open' && (!t.dueAt || t.dueAt.slice(0,10)===todayISO()));
      if (!todays.length) { appendUI("Jarvis: "); await typeAndSpeak("No open tasks for today.", tone, (t)=>updateLastAssistant(t)); setIsProcessing(false); return; }
      let prompt = "Quick check-in — reply like “done 1 good” or “snooze 2 30m”:\n";
      prompt += todays.map((t,i)=>`${i+1}. ${t.text}${t.dueAt?` — ${new Date(t.dueAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}`:''}`).join('\n');
      appendUI("Jarvis: "); await typeAndSpeak(prompt, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }

    /* ---------- News personalization intents ---------- */
    const follow = userText.match(/^follow (topic )?(.+)/i);
    if (follow) {
      const term = follow[2].trim().toLowerCase();
      const next = [...new Set([...interests, term])];
      setInterests(next); saveInterests(next);
      appendUI("Jarvis: "); await typeAndSpeak(`Following topic: ${term}. I’ll highlight matching headlines.`, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }
    const unfollow = userText.match(/^unfollow (topic )?(.+)/i);
    if (unfollow) {
      const term = unfollow[2].trim().toLowerCase();
      const next = interests.filter(x => x !== term);
      setInterests(next); saveInterests(next);
      appendUI("Jarvis: "); await typeAndSpeak(`Removed topic: ${term}.`, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }
    if (/^(my topics|list topics)$/i.test(userText)) {
      const txt = interests.length ? `Topics: ${interests.join(', ')}` : "You’re not following any topics yet. Try: follow topic AI";
      appendUI("Jarvis: "); await typeAndSpeak(txt, tone, (t)=>updateLastAssistant(t));
      setIsProcessing(false); return;
    }

    /* ---------- NEWS INTENT (robust) ---------- */
    const normalized = userText.toLowerCase().replace(/\s+/g, ''); // handles "thenews", "th enews"
    const askedNews = /(news|headline|headlines|update|updates|today|thismorning|thisevening)/i.test(normalized);
    const sourceOnly = parseNewsSource(userText);

    if (askedNews || sourceOnly || newsPending) {
      showTyping();
      speakStart(tone, voiceEnabled);
      try {
        const src = sourceOnly || "bbc";
        const { source, items, fetchedAt } = await fetchNewsHeadlines(src);
        const newsObj = { source, items, fetchedAt };
        setLastNews(newsObj);
        saveState({ lastNews: newsObj });

        const when = fetchedAt.toLocaleString();
        let text = `Today’s headlines — ${source.toUpperCase()} \n(${when})\n\n`;
        updateTyping(text);
        speakPush(`Here are the latest headlines from ${source}. `);

        // Personalized "Important for you"
        if (interests?.length) {
          const imp = items.filter(it => {
            const ttl = (it.title||'').toLowerCase();
            return interests.some(k => ttl.includes(k.toLowerCase()));
          });
          if (imp.length) {
            let block = "✨ Important for you:\n";
            imp.slice(0,5).forEach((it) => {
              block += `• ${it.title}${it.url ? ` — ${it.url}` : ""}\n`;
            });
            text += block + "\n";
            updateTyping(text);
            speakPush("I highlighted a few that match your interests. ");
          }
        }

        for (let i = 0; i < Math.min(10, items.length); i++) {
          const it = items[i];
          const line = `${i + 1}. ${it.title}${it.url ? ` — ${it.url}` : ""}\n`;
          text += line;
          updateTyping(text);
          speakPush(line + " ");
          await sleep(70);
        }

        text += `\nSay “open number 3” or “more on 5”, or “switch to Reuters/NPR/BBC”.`;
        updateLastAssistant(text);
        setNewsPending(false);
      } catch (e) {
        updateLastAssistant("I couldn’t reach the news service right now. Make sure the proxy is running with `node proxy.js`. Want me to try again or switch source (BBC/Reuters/NPR)?");
      } finally {
        hideTyping();
        speakStop();
        setIsProcessing(false);
      }
      return;
    }

    /* ---------- LLM CHAT ---------- */
    try {
      let reply = "";

      if (USE_OLLAMA) {
        const recent = chatHistory.slice(-1 - 2 * MAX_TURNS);
        const messages = [...recent, { role: "user", content: userText }];

        if (USE_STREAMING) {
          try {
            showTyping();
            speakStart(tone, voiceEnabled);

            reply = await askOllamaStream(messages, (token, full) => {
              updateTyping(full);
              speakPush(token);
            });

            if (looksLikeRefusal(reply)) reply = educationalEyeOutline();
            reply = shapeReplyForTone(reply, tone);
            updateLastAssistant(reply);

            const nextHistory = [...messages, { role: "assistant", content: reply }];
            setChatHistory(nextHistory);
            saveState({ chatHistory: nextHistory });

            speakStop();
          } catch {
            appendUI("Jarvis: ");
            reply = await askOllama(messages);
            if (looksLikeRefusal(reply)) reply = educationalEyeOutline();
            reply = shapeReplyForTone(reply, tone);
            await typeAndSpeak(reply, tone, (txt) => updateLastAssistant(txt));

            const nextHistory = [...messages, { role: "assistant", content: reply }];
            setChatHistory(nextHistory);
            saveState({ chatHistory: nextHistory });
          } finally {
            hideTyping();
          }
        } else {
          appendUI("Jarvis: ");
          reply = await askOllama(messages);
          if (looksLikeRefusal(reply)) reply = educationalEyeOutline();
          reply = shapeReplyForTone(reply, tone);
          await typeAndSpeak(reply, tone, (txt) => updateLastAssistant(txt));

          const nextHistory = [...messages, { role: "assistant", content: reply }];
          setChatHistory(nextHistory);
          saveState({ chatHistory: nextHistory });
        }
      } else {
        appendUI("Jarvis: ");
        reply = generateOfflineReply(userText);
        reply = shapeReplyForTone(reply, tone);
        await typeAndSpeak(reply, tone, (txt) => updateLastAssistant(txt));
      }
    } catch (err) {
      const fallback = shapeReplyForTone(generateOfflineReply(userText), tone);
      appendUI("Jarvis: ");
      await typeAndSpeak(fallback, tone, (txt) => updateLastAssistant(txt));
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <View style={styles.container}>
      {!videoFinished ? (
        <VideoBackground onVideoEnd={handleVideoEnd} />
      ) : (
        <>
          <View style={styles.center}>
            <Animated.View style={[styles.orb, { transform: [{ rotate: spin }] }]} />
          </View>

          <FlipUpCalendar />

          <ScrollView
            ref={scrollRef}
            style={{ position: 'absolute', top: 100, left: 20, right: 20, bottom: 100 }}
            contentContainerStyle={{ paddingBottom: 8, paddingHorizontal: 10 }}
          >
            {conversation.map((msg, idx) => (
              <Text key={idx} style={{ color: msg.startsWith("Jarvis") ? "#00ffff" : "#fff", fontSize: 14, marginBottom: 6 }}>
                {msg}
              </Text>
            ))}
          </ScrollView>

          <View style={{ position: 'absolute', bottom: 40, left: 20, right: 20, flexDirection: 'row', alignItems: 'center' }}>
            <TextInput
              style={{ flex: 1, borderWidth: 1, borderColor: '#00ffff', borderRadius: 8, padding: 10, marginRight: 10, color: '#fff' }}
              placeholder="Type something for Jarvis..."
              placeholderTextColor="#aaa"
              value={input}
              onChangeText={setInput}
              onSubmitEditing={handleSend}
              blurOnSubmit={false}
            />
            <Button title="Send" onPress={handleSend} color="#00ffff" disabled={isProcessing} />
            <View style={{ width: 8 }} />
            <Button title="News" onPress={() => { if (!isProcessing) { setInput("news today from bbc"); setTimeout(() => handleSend(), 0); }}} color="#00ffff" />
            <View style={{ width: 8 }} />
            <Button title="Tasks" onPress={() => { if (!isProcessing) { setInput("check-in me"); setTimeout(() => handleSend(), 0); }}} color="#00ffff" />
            <View style={{ width: 8 }} />
            <TouchableOpacity
              onPress={() => {
                setVoiceEnabled(v => {
                  const nv = !v;
                  saveState({ voiceEnabled: nv });
                  try { Speech.stop(); } catch {}
                  return nv;
                });
              }}
              style={{ paddingHorizontal: 12, height: 40, justifyContent: 'center',
                       borderWidth: 1, borderColor: '#00ffff', borderRadius: 8 }}
            >
              <Text style={{ color: '#00ffff' }}>{voiceEnabled ? "Mute" : "Speak"}</Text>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  );
}

/* ===============================
   Styles
================================= */
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0b0c2a' },
  center: {
    position: 'absolute', top: '35%', left: '50%',
    transform: [{ translateX: -75 }], zIndex: 2,
  },
  orb: {
    width: 150, height: 150, borderRadius: 75,
    borderColor: '#00FFFF', borderWidth: 3,
    backgroundColor: 'rgba(0,255,255,0.05)',
    shadowColor: '#00FFFF', shadowOpacity: 0.8, shadowRadius: 20,
    shadowOffset: { width: 0, height: 0 },
  },
  calendarContainer: {
    position: 'absolute', top: 40, right: 20, padding: 10,
    backgroundColor: 'rgba(0, 255, 255, 0.1)', borderColor: '#00ffff', borderWidth: 1,
    borderRadius: 8, shadowColor: '#00ffff', shadowOpacity: 0.7, shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 }, zIndex: 4,
  },
  dateText: { fontSize: 16, color: '#00ffff', fontFamily: 'monospace', textAlign: 'right' },
  timeText: { fontSize: 14, color: '#ffffff', fontFamily: 'monospace', textAlign: 'right' },
});
