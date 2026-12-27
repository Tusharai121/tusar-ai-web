const STORAGE_SESSIONS_KEY = "tusar_ai_sessions_v1";
const STORAGE_LANG_KEY = "tusar_ai_lang_v1";
const BENGALI_REGEX = /[\u0980-\u09FF]/;

const PROMPT_SUGGESTIONS = [
  {
    title: "বাংলায় সাহায্য",
    prompt: "আসসালামু আলাইকুম! আজকের দিনটি সুন্দরভাবে পরিকল্পনার ৫টি টিপস দাও।",
    bn: true,
  },
  {
    title: "ইংরেজি অনুবাদ",
    prompt: "“আমি বাংলা ও ইংরেজি দুই ভাষাতেই কথা বলতে পারি” — এটি সুন্দর ইংরেজিতে অনুবাদ করো।",
    bn: true,
  },
  {
    title: "Explain Simply",
    prompt: "Explain artificial intelligence in simple terms with a real-life example.",
    bn: false,
  },
  {
    title: "Write Code",
    prompt: "Write a clean JavaScript function to validate an email address with examples.",
    bn: false,
  },
];

// App State
const state = {
  sessions: loadSessions(),
  activeSessionId: null,
  preferredLanguage: loadLanguage(),
  searchQuery: "",
  isGenerating: false,
  streamingText: "",
  inlineError: null,
  lastFailedPrompt: null,
  geminiConfigured: true,
  bannerDismissed: false,
  abortController: null,
  deferredInstallPrompt: null,
  pendingModalAction: null,
};

// Elements
const els = {
  historyPanel: document.getElementById("history-panel"),
  drawerScrim: document.getElementById("drawer-scrim"),
  openDrawerBtn: document.getElementById("open-drawer-btn"),
  closeDrawerBtn: document.getElementById("close-drawer-btn"),
  historyDot: document.getElementById("history-dot"),
  drawerNewChatBtn: document.getElementById("drawer-new-chat-btn"),
  topbarNewChatBtn: document.getElementById("topbar-new-chat-btn"),
  clearChatBtn: document.getElementById("clear-chat-btn"),
  clearAllBtn: document.getElementById("clear-all-btn"),
  installAppBtn: document.getElementById("install-app-btn"),
  searchInput: document.getElementById("search-input"),
  clearSearchBtn: document.getElementById("clear-search-btn"),
  sessionList: document.getElementById("session-list"),
  statusDot: document.getElementById("status-dot"),
  topSubtitle: document.getElementById("top-subtitle"),
  setupBanner: document.getElementById("setup-banner"),
  dismissBannerBtn: document.getElementById("dismiss-banner-btn"),
  chatViewport: document.getElementById("chat-viewport"),
  welcomeView: document.getElementById("welcome-view"),
  suggestionGrid: document.getElementById("suggestion-grid"),
  messagesList: document.getElementById("messages-list"),
  scrollBottomBtn: document.getElementById("scroll-bottom-btn"),
  chatForm: document.getElementById("chat-form"),
  messageInput: document.getElementById("message-input"),
  sendBtn: document.getElementById("send-btn"),
  langChips: Array.from(document.querySelectorAll(".lang-chip")),
  confirmModal: document.getElementById("confirm-modal"),
  modalTitle: document.getElementById("modal-title"),
  modalMessage: document.getElementById("modal-message"),
  modalCancelBtn: document.getElementById("modal-cancel-btn"),
  modalConfirmBtn: document.getElementById("modal-confirm-btn"),
  toast: document.getElementById("toast"),
};

function loadSessions() {
  try {
    const raw = localStorage.getItem(STORAGE_SESSIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSessions() {
  try {
    localStorage.setItem(STORAGE_SESSIONS_KEY, JSON.stringify(state.sessions));
  } catch {
    showToast("Storage full — please clear old chats.");
  }
}

function loadLanguage() {
  try {
    const saved = localStorage.getItem(STORAGE_LANG_KEY);
    return ["auto", "bn", "en"].includes(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

function saveLanguage(lang) {
  state.preferredLanguage = lang;
  try {
    localStorage.setItem(STORAGE_LANG_KEY, lang);
  } catch {
    // Ignore private-browsing quota issues
  }
}

function generateId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function containsBengali(text) {
  return BENGALI_REGEX.test(text || "");
}

function getActiveSession() {
  return state.sessions.find((s) => s.id === state.activeSessionId) || null;
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatShortDate(ts) {
  try {
    return new Date(ts).toLocaleDateString([], { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add("hidden");
  }, 2200);
}

function openDrawer() {
  els.historyPanel.classList.add("open");
  els.drawerScrim.classList.remove("hidden");
}

function closeDrawer() {
  els.historyPanel.classList.remove("open");
  els.drawerScrim.classList.add("hidden");
}

function openConfirmModal({ title, message, confirmLabel, onConfirm }) {
  els.modalTitle.textContent = title;
  els.modalMessage.textContent = message;
  els.modalConfirmBtn.textContent = confirmLabel;
  state.pendingModalAction = onConfirm;
  els.confirmModal.classList.remove("hidden");
}

function closeConfirmModal() {
  els.confirmModal.classList.add("hidden");
  state.pendingModalAction = null;
}

// XSS-safe DOM-based inline markdown renderer (bold + inline code)
function appendInlineFormatted(parent, text) {
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end !== -1) {
        const strong = document.createElement("strong");
        strong.textContent = text.slice(i + 2, end);
        parent.appendChild(strong);
        i = end + 2;
        continue;
      }
    }
    if (text[i] === "`") {
      const end = text.indexOf("`", i + 1);
      if (end !== -1) {
        const code = document.createElement("code");
        code.className = "inline-code";
        code.textContent = text.slice(i + 1, end);
        parent.appendChild(code);
        i = end + 1;
        continue;
      }
    }
    const nextBold = text.indexOf("**", i);
    const nextCode = text.indexOf("`", i);
    let next = text.length;
    if (nextBold !== -1 && nextBold < next) next = nextBold;
    if (nextCode !== -1 && nextCode < next) next = nextCode;
    if (next === i) {
      parent.appendChild(document.createTextNode(text[i]));
      i += 1;
    } else {
      parent.appendChild(document.createTextNode(text.slice(i, next)));
      i = next;
    }
  }
}

function createCopyButton(textToCopy, isBengali = false) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.setAttribute("aria-label", "Copy response");

  const copySvg =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
  const checkSvg =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>';

  btn.innerHTML = `${copySvg}<span>Copy</span>`;
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(textToCopy);
    } catch {
      const area = document.createElement("textarea");
      area.value = textToCopy;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    btn.classList.add("copied");
    btn.innerHTML = `${checkSvg}<span>${isBengali ? "কপি হয়েছে" : "Copied"}</span>`;
    showToast(isBengali ? "কপি হয়েছে" : "Copied to clipboard");
    setTimeout(() => {
      btn.classList.remove("copied");
      btn.innerHTML = `${copySvg}<span>Copy</span>`;
    }, 2000);
  });
  return btn;
}

function renderFormattedContent(container, rawText) {
  const lines = (rawText || "").split(/\r?\n/);
  let i = 0;
  let paragraphLines = [];

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join("\n");
    const p = document.createElement("p");
    if (containsBengali(text)) p.classList.add("bn");
    paragraphLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      appendInlineFormatted(p, line);
    });
    container.appendChild(p);
    paragraphLines = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```")) {
      flushParagraph();
      const lang = trimmed.slice(3).trim() || "code";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trimStart().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      const codeText = codeLines.join("\n");
      const card = document.createElement("div");
      card.className = "code-card";
      const head = document.createElement("div");
      head.className = "code-card-head";
      const langLabel = document.createElement("span");
      langLabel.className = "code-lang";
      langLabel.textContent = lang;
      head.appendChild(langLabel);
      head.appendChild(createCopyButton(codeText, false));
      const pre = document.createElement("pre");
      pre.textContent = codeText;
      card.appendChild(head);
      card.appendChild(pre);
      container.appendChild(card);
    } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      flushParagraph();
      const row = document.createElement("div");
      row.className = "msg-bullet";
      const dot = document.createElement("span");
      dot.className = "msg-bullet-dot";
      const content = document.createElement("div");
      const bulletText = trimmed.slice(2).trim();
      if (containsBengali(bulletText)) content.classList.add("bn");
      appendInlineFormatted(content, bulletText);
      row.appendChild(dot);
      row.appendChild(content);
      container.appendChild(row);
    } else if (!trimmed) {
      flushParagraph();
    } else {
      paragraphLines.push(line);
    }
    i += 1;
  }
  flushParagraph();
}

function renderSuggestions() {
  els.suggestionGrid.replaceChildren();
  PROMPT_SUGGESTIONS.forEach((item) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "suggestion-card";
    const title = document.createElement("div");
    title.className = `suggestion-title ${item.bn ? "bn" : ""}`;
    title.textContent = item.title;
    const prompt = document.createElement("div");
    prompt.className = `suggestion-prompt ${item.bn ? "bn" : ""}`;
    prompt.textContent = item.prompt;
    card.appendChild(title);
    card.appendChild(prompt);
    card.addEventListener("click", () => sendMessage(item.prompt));
    els.suggestionGrid.appendChild(card);
  });
}

function renderSessions() {
  const query = state.searchQuery.trim().toLowerCase();
  const filtered = query
    ? state.sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(query) ||
          (s.preview || "").toLowerCase().includes(query)
      )
    : state.sessions;

  els.clearSearchBtn.classList.toggle("hidden", !state.searchQuery);
  els.historyDot.classList.toggle("hidden", state.sessions.length === 0);
  els.clearAllBtn.disabled = state.sessions.length === 0;

  els.sessionList.replaceChildren();
  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "session-empty";
    const title = document.createElement("strong");
    title.textContent = query ? "No matching chats found" : "No conversations yet";
    empty.appendChild(title);
    if (!query) {
      empty.appendChild(
        document.createTextNode("Start a new chat in Bengali or English and it will appear here.")
      );
    }
    els.sessionList.appendChild(empty);
    return;
  }

  filtered.forEach((session) => {
    const item = document.createElement("div");
    item.className = `session-item ${session.id === state.activeSessionId ? "active" : ""}`;
    item.setAttribute("role", "listitem");

    if (session.id === state.activeSessionId) {
      const bar = document.createElement("span");
      bar.className = "session-bar";
      item.appendChild(bar);
    }

    const info = document.createElement("div");
    info.className = "session-info";
    const title = document.createElement("div");
    title.className = `session-title ${containsBengali(session.title) ? "bn" : ""}`;
    title.textContent = session.title;
    const meta = document.createElement("div");
    meta.className = `session-meta ${containsBengali(session.preview) ? "bn" : ""}`;
    meta.textContent = session.preview
      ? `${formatShortDate(session.updatedAt)} • ${session.preview}`
      : formatShortDate(session.updatedAt);
    info.appendChild(title);
    info.appendChild(meta);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn tiny";
    delBtn.setAttribute("aria-label", "Delete conversation");
    delBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>';
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openConfirmModal({
        title: "Delete conversation?",
        message: "This conversation will be removed from your browser storage.",
        confirmLabel: "Delete",
        onConfirm: () => {
          state.sessions = state.sessions.filter((s) => s.id !== session.id);
          if (state.activeSessionId === session.id) {
            stopGenerating();
            state.activeSessionId = null;
            state.inlineError = null;
            state.lastFailedPrompt = null;
          }
          saveSessions();
          renderAll();
        },
      });
    });

    item.appendChild(info);
    item.appendChild(delBtn);
    item.addEventListener("click", () => {
      if (state.activeSessionId !== session.id) {
        stopGenerating();
        state.activeSessionId = session.id;
        state.inlineError = null;
        state.lastFailedPrompt = null;
      }
      closeDrawer();
      renderAll();
    });
    els.sessionList.appendChild(item);
  });
}

function renderTopBar() {
  const active = getActiveSession();
  const statusLabel = state.geminiConfigured ? "Live • Gemini AI" : "Setup Required";
  els.topSubtitle.textContent = active ? active.title : statusLabel;
  if (active && containsBengali(active.title)) {
    els.topSubtitle.classList.add("bn");
  } else {
    els.topSubtitle.classList.remove("bn");
  }
  els.statusDot.classList.toggle("live", state.geminiConfigured);
  els.clearChatBtn.classList.toggle(
    "hidden",
    !active || active.messages.length === 0 || state.isGenerating
  );
  els.setupBanner.classList.toggle("hidden", state.geminiConfigured || state.bannerDismissed);
}

function renderLanguageState() {
  els.langChips.forEach((chip) => {
    chip.classList.toggle("active", chip.dataset.lang === state.preferredLanguage);
  });
  if (state.preferredLanguage === "bn") {
    els.messageInput.placeholder = "যেকোনো প্রশ্ন বাংলায় লিখুন…";
    els.messageInput.classList.add("bn-text");
  } else if (state.preferredLanguage === "en") {
    els.messageInput.placeholder = "Ask anything in English…";
    els.messageInput.classList.remove("bn-text");
  } else {
    els.messageInput.placeholder = "Ask anything / যেকোনো প্রশ্ন লিখুন…";
    els.messageInput.classList.toggle("bn-text", containsBengali(els.messageInput.value));
  }
}

function updateComposerButton() {
  const sendIcon = els.sendBtn.querySelector(".send-icon");
  const stopIcon = els.sendBtn.querySelector(".stop-icon");
  if (state.isGenerating) {
    els.sendBtn.disabled = false;
    els.sendBtn.setAttribute("aria-label", "Stop generating");
    sendIcon.classList.add("hidden");
    stopIcon.classList.remove("hidden");
  } else {
    els.sendBtn.disabled = els.messageInput.value.trim().length === 0;
    els.sendBtn.setAttribute("aria-label", "Send message");
    sendIcon.classList.remove("hidden");
    stopIcon.classList.add("hidden");
  }
}

function renderMessages() {
  const active = getActiveSession();
  const messages = active ? active.messages : [];
  const hasContent = messages.length > 0 || state.isGenerating || Boolean(state.inlineError);

  els.welcomeView.classList.toggle("hidden", hasContent);
  els.messagesList.classList.toggle("hidden", !hasContent);
  if (!hasContent) return;

  els.messagesList.replaceChildren();

  messages.forEach((msg) => {
    const row = document.createElement("div");
    row.className = `msg-row ${msg.role}`;

    if (msg.role === "user") {
      const bubble = document.createElement("div");
      bubble.className = `msg-bubble-user ${containsBengali(msg.content) ? "bn" : ""}`;
      bubble.textContent = msg.content;
      const time = document.createElement("div");
      time.className = "msg-time";
      time.textContent = formatTime(msg.timestamp);
      row.appendChild(bubble);
      row.appendChild(time);
    } else {
      const layout = document.createElement("div");
      layout.className = "msg-ai-layout";
      const avatar = document.createElement("img");
      avatar.src = "/icons/avatar.jpg";
      avatar.alt = "TUSAR AI";
      avatar.className = "mini-avatar";
      const body = document.createElement("div");
      body.className = "msg-ai-body";

      const head = document.createElement("div");
      head.className = "msg-ai-header";
      const name = document.createElement("span");
      name.className = "brand-wordmark small";
      name.textContent = "TUSAR AI";
      head.appendChild(name);

      const bubble = document.createElement("div");
      bubble.className = "msg-bubble-ai";
      renderFormattedContent(bubble, msg.content);

      const actions = document.createElement("div");
      actions.className = "msg-actions";
      const time = document.createElement("span");
      time.className = "msg-time";
      time.textContent = formatTime(msg.timestamp);
      actions.appendChild(time);
      actions.appendChild(createCopyButton(msg.content, containsBengali(msg.content)));

      body.appendChild(head);
      body.appendChild(bubble);
      body.appendChild(actions);
      layout.appendChild(avatar);
      layout.appendChild(body);
      row.appendChild(layout);
    }
    els.messagesList.appendChild(row);
  });

  if (state.isGenerating) {
    const isBn =
      state.preferredLanguage === "bn" || containsBengali(state.streamingText);
    const statusText = !state.streamingText
      ? isBn
        ? "TUSAR AI ভাবছে…"
        : "TUSAR AI is thinking…"
      : isBn
      ? "TUSAR AI উত্তর লিখছে…"
      : "TUSAR AI is writing…";

    const row = document.createElement("div");
    row.className = "msg-row assistant";
    const layout = document.createElement("div");
    layout.className = "msg-ai-layout";
    const avatar = document.createElement("img");
    avatar.src = "/icons/avatar.jpg";
    avatar.alt = "TUSAR AI";
    avatar.className = "mini-avatar";
    const body = document.createElement("div");
    body.className = "msg-ai-body";

    const head = document.createElement("div");
    head.className = "msg-ai-header";
    const name = document.createElement("span");
    name.className = "brand-wordmark small";
    name.textContent = "TUSAR AI";
    head.appendChild(name);

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble-ai streaming";

    if (!state.streamingText) {
      const typing = document.createElement("div");
      typing.className = "typing-row";
      const dots = document.createElement("div");
      dots.className = "typing-dots";
      dots.append(document.createElement("span"), document.createElement("span"), document.createElement("span"));
      const label = document.createElement("span");
      label.className = `typing-label ${isBn ? "bn" : ""}`;
      label.textContent = statusText;
      typing.append(dots, label);
      bubble.appendChild(typing);
    } else {
      renderFormattedContent(bubble, state.streamingText);
      const status = document.createElement("div");
      status.className = `stream-status ${isBn ? "bn" : ""}`;
      const cursor = document.createElement("span");
      cursor.className = "stream-cursor";
      status.append(cursor, document.createTextNode(statusText));
      bubble.appendChild(status);
    }

    body.append(head, bubble);
    layout.append(avatar, body);
    row.appendChild(layout);
    els.messagesList.appendChild(row);
  }

  if (state.inlineError) {
    const card = document.createElement("div");
    card.className = "error-card";
    const head = document.createElement("div");
    head.className = "error-head";
    head.textContent = "Could not get a response";
    const msg = document.createElement("p");
    msg.className = "error-msg";
    msg.textContent = state.inlineError;
    card.append(head, msg);

    if (state.lastFailedPrompt) {
      const actions = document.createElement("div");
      actions.className = "error-actions";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "retry-btn";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => {
        const prompt = state.lastFailedPrompt;
        sendMessage(prompt, { saveUserMessage: false });
      });
      actions.appendChild(retry);
      card.appendChild(actions);
    }
    els.messagesList.appendChild(card);
  }
}

function scrollToBottom(instant = false) {
  els.chatViewport.scrollTo({
    top: els.chatViewport.scrollHeight,
    behavior: instant ? "auto" : "smooth",
  });
}

function updateScrollButton() {
  const distanceFromBottom =
    els.chatViewport.scrollHeight - els.chatViewport.scrollTop - els.chatViewport.clientHeight;
  els.scrollBottomBtn.classList.toggle("hidden", distanceFromBottom < 120);
}

function renderAll({ scroll = false } = {}) {
  renderTopBar();
  renderSessions();
  renderLanguageState();
  renderMessages();
  updateComposerButton();
  if (scroll) {
    requestAnimationFrame(() => scrollToBottom(false));
  }
}

function stopGenerating() {
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
  }
  if (state.isGenerating && state.streamingText.trim()) {
    const session = getActiveSession();
    if (session) {
      session.messages.push({
        id: generateId(),
        role: "assistant",
        content: state.streamingText.trim(),
        timestamp: Date.now(),
      });
      session.preview = state.streamingText.replace(/[*`#\n]+/g, " ").trim().slice(0, 80);
      session.updatedAt = Date.now();
      saveSessions();
    }
  }
  state.isGenerating = false;
  state.streamingText = "";
}

async function sendMessage(overridePrompt, { saveUserMessage = true } = {}) {
  const prompt = (overridePrompt ?? els.messageInput.value).trim();
  if (!prompt || state.isGenerating) return;

  if (overridePrompt === undefined) {
    els.messageInput.value = "";
    autoResizeTextarea();
  }

  state.inlineError = null;
  state.lastFailedPrompt = null;

  let session = getActiveSession();
  if (!session) {
    session = {
      id: generateId(),
      title: prompt.replace(/\s+/g, " ").slice(0, 42) + (prompt.length > 42 ? "…" : ""),
      preview: "",
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    state.sessions.unshift(session);
    state.activeSessionId = session.id;
  }

  if (saveUserMessage) {
    session.messages.push({
      id: generateId(),
      role: "user",
      content: prompt,
      timestamp: Date.now(),
    });
    session.preview = prompt.replace(/\s+/g, " ").slice(0, 80);
    session.updatedAt = Date.now();
    // Move active session to top
    state.sessions = [session, ...state.sessions.filter((s) => s.id !== session.id)];
    saveSessions();
  }

  const history = session.messages.slice(-20).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const controller = new AbortController();
  state.abortController = controller;
  state.isGenerating = true;
  state.streamingText = "";
  renderAll({ scroll: true });

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt,
        history,
        preferredLanguage: state.preferredLanguage,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      let errMsg = `Server error (${response.status}). Please retry.`;
      try {
        const data = await response.json();
        if (data?.error) errMsg = data.error;
        if (data?.code === "MISSING_API_KEY") {
          state.geminiConfigured = false;
        }
      } catch {
        // Keep generic message
      }
      throw new Error(errMsg);
    }

    const reader = response.body?.getReader();
    if (!reader) throw new Error("Empty response from server.");

    const decoder = new TextDecoder();
    let buffer = "";
    let currentEvent = "message";
    let accumulated = "";
    let streamError = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          const raw = line.slice(5).trim();
          if (!raw) continue;
          try {
            const payload = JSON.parse(raw);
            if (currentEvent === "chunk" && payload.delta) {
              accumulated += payload.delta;
              state.streamingText = accumulated;
              renderMessages();
              scrollToBottom(true);
            } else if (currentEvent === "error") {
              streamError = payload.message || "Could not generate a response.";
            }
          } catch {
            // Ignore partial JSON chunk
          }
        } else if (line === "") {
          currentEvent = "message";
        }
      }
    }

    if (streamError) {
      throw new Error(streamError);
    }

    const finalText = accumulated.trim();
    if (!finalText) {
      throw new Error("Gemini returned an empty response. Please retry.");
    }

    session.messages.push({
      id: generateId(),
      role: "assistant",
      content: finalText,
      timestamp: Date.now(),
    });
    session.preview = finalText.replace(/[*`#\n]+/g, " ").trim().slice(0, 80);
    session.updatedAt = Date.now();
    saveSessions();
  } catch (err) {
    if (err?.name === "AbortError") {
      return;
    }
    state.inlineError = err?.message || "Network error. Please check your connection and retry.";
    state.lastFailedPrompt = prompt;
  } finally {
    state.isGenerating = false;
    state.streamingText = "";
    state.abortController = null;
    renderAll({ scroll: true });
  }
}

function autoResizeTextarea() {
  els.messageInput.style.height = "auto";
  els.messageInput.style.height = `${Math.min(els.messageInput.scrollHeight, 132)}px`;
}

function startNewChat() {
  stopGenerating();
  state.activeSessionId = null;
  state.inlineError = null;
  state.lastFailedPrompt = null;
  els.messageInput.value = "";
  autoResizeTextarea();
  closeDrawer();
  renderAll();
  els.messageInput.focus();
}

async function checkServerHealth() {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    state.geminiConfigured = Boolean(data?.geminiConfigured);
    renderTopBar();
  } catch {
    state.topSubtitleOffline = true;
    els.topSubtitle.textContent = "Offline";
    els.statusDot.classList.remove("live");
  }
}

// Event Listeners
els.openDrawerBtn.addEventListener("click", openDrawer);
els.closeDrawerBtn.addEventListener("click", closeDrawer);
els.drawerScrim.addEventListener("click", closeDrawer);
els.drawerNewChatBtn.addEventListener("click", startNewChat);
els.topbarNewChatBtn.addEventListener("click", startNewChat);

els.clearChatBtn.addEventListener("click", () => {
  const active = getActiveSession();
  if (!active) return;
  openConfirmModal({
    title: "Clear this conversation?",
    message: "All messages in this chat will be removed from your browser.",
    confirmLabel: "Clear",
    onConfirm: () => {
      stopGenerating();
      active.messages = [];
      active.preview = "";
      active.updatedAt = Date.now();
      state.inlineError = null;
      state.lastFailedPrompt = null;
      saveSessions();
      showToast("Chat cleared");
      renderAll();
    },
  });
});

els.clearAllBtn.addEventListener("click", () => {
  if (state.sessions.length === 0) return;
  openConfirmModal({
    title: "Clear all chat history?",
    message: "Every saved conversation will be permanently deleted from your browser.",
    confirmLabel: "Clear All",
    onConfirm: () => {
      stopGenerating();
      state.sessions = [];
      state.activeSessionId = null;
      state.searchQuery = "";
      state.inlineError = null;
      state.lastFailedPrompt = null;
      els.searchInput.value = "";
      saveSessions();
      showToast("All chat history cleared");
      renderAll();
    },
  });
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  renderSessions();
});

els.clearSearchBtn.addEventListener("click", () => {
  state.searchQuery = "";
  els.searchInput.value = "";
  renderSessions();
});

els.dismissBannerBtn.addEventListener("click", () => {
  state.bannerDismissed = true;
  renderTopBar();
});

els.langChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    saveLanguage(chip.dataset.lang);
    renderLanguageState();
  });
});

els.messageInput.addEventListener("input", () => {
  autoResizeTextarea();
  updateComposerButton();
  if (state.preferredLanguage === "auto") {
    els.messageInput.classList.toggle("bn-text", containsBengali(els.messageInput.value));
  }
});

els.messageInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (!state.isGenerating && els.messageInput.value.trim()) {
      sendMessage();
    }
  }
});

els.chatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (state.isGenerating) {
    stopGenerating();
    renderAll();
  } else {
    sendMessage();
  }
});

els.chatViewport.addEventListener("scroll", updateScrollButton);
els.scrollBottomBtn.addEventListener("click", () => scrollToBottom(false));

els.modalCancelBtn.addEventListener("click", closeConfirmModal);
els.modalConfirmBtn.addEventListener("click", () => {
  const fn = state.pendingModalAction;
  closeConfirmModal();
  if (typeof fn === "function") fn();
});

els.confirmModal.addEventListener("click", (e) => {
  if (e.target === els.confirmModal) closeConfirmModal();
});

// PWA Install Prompt (Chrome Add to Home Screen)
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  state.deferredInstallPrompt = e;
  els.installAppBtn.classList.remove("hidden");
});

els.installAppBtn.addEventListener("click", async () => {
  if (!state.deferredInstallPrompt) return;
  state.deferredInstallPrompt.prompt();
  const choice = await state.deferredInstallPrompt.userChoice;
  if (choice?.outcome === "accepted") {
    showToast("TUSAR AI added to Home Screen!");
  }
  state.deferredInstallPrompt = null;
  els.installAppBtn.classList.add("hidden");
});

// Register Service Worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Service worker registration skipped on unsupported origins
    });
  });
}

// Init
renderSuggestions();
renderAll();
checkServerHealth();
