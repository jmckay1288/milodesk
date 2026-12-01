/*
 * Budds Creek Group — self-hosted AI chat widget (frontend)
 * ----------------------------------------------------------
 * One self-contained vanilla-JS file. No dependencies.
 *
 * Embed it on any page with a script tag, e.g.:
 *
 *   <script src="https://YOUR-WORKER.workers.dev/widget.js"
 *           data-site="genealogy"
 *           data-endpoint="https://YOUR-WORKER.workers.dev"
 *           data-name="Genealogy Detective Service"
 *           data-color="#2e6b34"
 *           data-greeting="Hi! Questions about family history research? Ask me anything."></script>
 *
 * Configuration route (chosen for simplicity + robustness):
 * everything the widget needs for display lives in data attributes on the
 * script tag itself — no extra config fetch, no CORS round-trip before the
 * bubble can render. The *business facts / system prompt* live server-side
 * in the Worker's SITES object, keyed by data-site.
 *
 *   data-site     (required) site key understood by the backend
 *   data-endpoint (required) base URL of the Worker (no trailing slash)
 *   data-name     business name shown in the panel header
 *   data-color    accent color for bubble / header / buttons (hex)
 *   data-greeting first assistant message shown when the panel opens
 *
 * Behaviour:
 *   - Floating bubble, bottom-right. Opens a chat panel.
 *   - Conversation history is kept in memory only (resets on page reload).
 *   - POST {site, messages} -> {endpoint}/chat, expects {reply}.
 *   - "Leave your number" button opens a lead form inside the panel:
 *     POST {site, name, contact, need} -> {endpoint}/lead.
 *   - Typing indicator while waiting. Mobile-friendly panel sizing.
 *   - Rendered inside a Shadow DOM so host-page CSS can't break it
 *     (and it can't break the host page).
 */
(function () {
  "use strict";

  // ---- Read configuration from this script tag --------------------------
  var script = document.currentScript;
  if (!script) return;

  var SITE = script.getAttribute("data-site") || "";
  var ENDPOINT = (script.getAttribute("data-endpoint") || "").replace(/\/+$/, "");
  var NAME = script.getAttribute("data-name") || "Chat with us";
  var COLOR = script.getAttribute("data-color") || "#2e6b34";
  var GREETING =
    script.getAttribute("data-greeting") ||
    "Hi! How can I help you today?";

  if (!SITE || !ENDPOINT) {
    // Misconfigured embed — fail quietly rather than break the page.
    if (window.console) console.warn("[chat-widget] data-site and data-endpoint are required.");
    return;
  }

  // ---- Styles (scoped inside the shadow root) ---------------------------
  var CSS = [
    ":host { all: initial; }",
    "* { box-sizing: border-box; font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }",
    ".bubble {",
    "  position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;",
    "  width: 60px; height: 60px; border-radius: 50%; border: none; cursor: pointer; padding: 0;",
    "  background: " + COLOR + "; color: #fff; box-shadow: 0 4px 16px rgba(0,0,0,.28);",
    "  display: flex; align-items: center; justify-content: center;",
    "  transition: transform .15s ease;",
    "}",
    ".bubble:hover { transform: scale(1.06); }",
    ".bubble svg { width: 28px; height: 28px; }",
    ".bubble img { width: 100%; height: 100%; display: block; border-radius: 50%; object-fit: cover; }",
    ".panel {",
    "  position: fixed; right: 20px; bottom: 92px; z-index: 2147483000;",
    "  width: 360px; max-width: calc(100vw - 24px);",
    "  height: 520px; max-height: calc(100dvh - 120px);",
    "  background: #fff; border-radius: 14px; overflow: hidden;",
    "  box-shadow: 0 12px 40px rgba(0,0,0,.30);",
    "  display: none; flex-direction: column;",
    "}",
    ".panel.open { display: flex; }",
    ".header { background: " + COLOR + "; color: #fff; padding: 14px 16px; display: flex; align-items: center; gap: 10px; }",
    ".header .title { font-size: 15px; font-weight: 600; line-height: 1.25; }",
    ".header .sub { font-size: 12px; opacity: .85; }",
    ".header button { margin-left: auto; background: none; border: none; color: #fff; font-size: 20px; cursor: pointer; line-height: 1; padding: 2px 4px; }",
    ".messages { flex: 1; min-height: 0; overflow-y: auto; padding: 14px; background: #f7f5f0; display: flex; flex-direction: column; gap: 8px; }",
    ".msg { max-width: 85%; padding: 9px 12px; border-radius: 12px; font-size: 14px; line-height: 1.45; white-space: pre-wrap; word-wrap: break-word; }",
    ".msg.bot { background: #fff; border: 1px solid #e3ded2; align-self: flex-start; border-bottom-left-radius: 4px; }",
    ".msg.user { background: " + COLOR + "; color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }",
    ".typing { align-self: flex-start; background: #fff; border: 1px solid #e3ded2; border-radius: 12px; padding: 10px 14px; display: none; }",
    ".typing span { display: inline-block; width: 7px; height: 7px; margin-right: 3px; border-radius: 50%; background: #b6ad97; animation: blink 1.2s infinite; }",
    ".typing span:nth-child(2) { animation-delay: .2s; }",
    ".typing span:nth-child(3) { animation-delay: .4s; margin-right: 0; }",
    "@keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }",
    ".leadbar { padding: 8px 12px; background: #fff; border-top: 1px solid #eee; }",
    ".leadbar button { width: 100%; background: #fff; color: " + COLOR + "; border: 1.5px solid " + COLOR + "; border-radius: 999px; padding: 7px 10px; font-size: 13.5px; font-weight: 600; cursor: pointer; }",
    ".leadbar button:hover { background: " + COLOR + "; color: #fff; }",
    ".leadform { display: none; flex: 0 1 auto; min-height: 0; overflow-y: auto; padding: 12px 14px; background: #fff; border-top: 1px solid #eee; }",
    ".leadform.open { display: block; }",
    ".leadform h4 { margin: 0 0 8px; font-size: 14px; color: #333; }",
    ".leadform label { display: block; font-size: 12.5px; color: #555; margin: 8px 0 3px; }",
    ".leadform input, .leadform textarea { width: 100%; border: 1px solid #ccc; border-radius: 8px; padding: 8px 10px; font-size: 14px; }",
    ".leadform textarea { resize: vertical; min-height: 52px; }",
    ".leadform .send { margin-top: 10px; width: 100%; background: " + COLOR + "; color: #fff; border: none; border-radius: 8px; padding: 9px; font-size: 14px; font-weight: 600; cursor: pointer; }",
    ".leadform .note { font-size: 12px; color: #2e6b34; margin-top: 8px; display: none; }",
    ".leadform .err { font-size: 12px; color: #b03a2a; margin-top: 8px; display: none; }",
    ".composer { display: flex; gap: 8px; padding: 10px; background: #fff; border-top: 1px solid #eee; }",
    ".composer input { flex: 1; border: 1px solid #ccc; border-radius: 999px; padding: 9px 14px; font-size: 14px; }",
    ".composer button { background: " + COLOR + "; color: #fff; border: none; border-radius: 999px; padding: 9px 16px; font-size: 14px; font-weight: 600; cursor: pointer; }",
    ".composer button:disabled, .composer input:disabled { opacity: .55; }",
    "@media (max-width: 480px) {",
    "  .panel { right: 12px; bottom: 88px; height: calc(100dvh - 110px); }",
    "  .bubble { right: 16px; bottom: 16px; }",
    "}"
  ].join("\n");

  // ---- Build DOM inside a shadow root -----------------------------------
  var host = document.createElement("div");
  host.setAttribute("aria-hidden", "false");
  var root = host.attachShadow({ mode: "open" });

  var style = document.createElement("style");
  style.textContent = CSS;
  root.appendChild(style);

  var wrap = document.createElement("div");
  var bubbleInner = SITE === "frontoffice"
    ? '<img src="data:image/jpeg;base64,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" alt="" aria-hidden="true">'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.5 0-3-.4-4.2-1.1L3 20l1.1-5.3A8.5 8.5 0 1 1 21 11.5z"/></svg>';
  wrap.innerHTML =
    '<button class="bubble" type="button" aria-label="Open chat with ' + escapeAttr(NAME) + '">' +
    bubbleInner +
    "</button>" +
    '<section class="panel" role="dialog" aria-label="Chat with ' + escapeAttr(NAME) + '">' +
    '  <div class="header">' +
    "    <div>" +
    '      <div class="title">' + escapeHtml(NAME) + "</div>" +
    '      <div class="sub">Typically replies right away</div>' +
    "    </div>" +
    '    <button type="button" class="close" aria-label="Close chat">&times;</button>' +
    "  </div>" +
    '  <div class="messages" aria-live="polite"></div>' +
    '  <div class="typing" aria-hidden="true"><span></span><span></span><span></span></div>' +
    '  <div class="leadbar"><button type="button" class="leadopen">Leave your number &mdash; we&rsquo;ll reach out</button></div>' +
    '  <form class="leadform" novalidate>' +
    "    <h4>Tell us how to reach you</h4>" +
    '    <label for="lf-name">Your name</label>' +
    '    <input id="lf-name" name="name" type="text" autocomplete="name" required>' +
    '    <label for="lf-contact">Phone or email</label>' +
    '    <input id="lf-contact" name="contact" type="text" autocomplete="email" required>' +
    '    <label for="lf-need">What do you need?</label>' +
    '    <textarea id="lf-need" name="need"></textarea>' +
    '    <button class="send" type="submit">Send</button>' +
    '    <div class="note" role="status"></div>' +
    '    <div class="err" role="alert"></div>' +
    "  </form>" +
    '  <form class="composer">' +
    '    <input type="text" aria-label="Type your message" placeholder="Type your message&hellip;" maxlength="1000" autocomplete="off">' +
    '    <button type="submit">Send</button>' +
    "  </form>" +
    "</section>";
  root.appendChild(wrap);
  document.body.appendChild(host);

  // ---- Element handles ---------------------------------------------------
  var bubble = root.querySelector(".bubble");
  var panel = root.querySelector(".panel");
  var closeBtn = root.querySelector(".close");
  var messagesEl = root.querySelector(".messages");
  var typingEl = root.querySelector(".typing");
  var composer = root.querySelector(".composer");
  var input = composer.querySelector("input");
  var sendBtn = composer.querySelector("button");
  var leadOpenBtn = root.querySelector(".leadopen");
  var leadForm = root.querySelector(".leadform");
  var leadNote = leadForm.querySelector(".note");
  var leadErr = leadForm.querySelector(".err");

  // ---- State -------------------------------------------------------------
  var history = []; // [{role: "user"|"assistant", content: "..."}]
  var greeted = false;
  var busy = false;

  // ---- Helpers -----------------------------------------------------------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function escapeAttr(s) {
    return escapeHtml(s);
  }
  function addMessage(role, text) {
    var div = document.createElement("div");
    div.className = "msg " + (role === "user" ? "user" : "bot");
    div.textContent = text;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  function setBusy(on) {
    busy = on;
    typingEl.style.display = on ? "block" : "none";
    input.disabled = on;
    sendBtn.disabled = on;
    if (on) messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  function postJson(path, payload) {
    return fetch(ENDPOINT + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    });
  }

  // ---- Open / close ------------------------------------------------------
  function openPanel() {
    panel.classList.add("open");
    if (!greeted) {
      greeted = true;
      addMessage("assistant", GREETING);
      history.push({ role: "assistant", content: GREETING });
    }
    setTimeout(function () { input.focus(); }, 50);
  }
  function closePanel() {
    panel.classList.remove("open");
    bubble.focus();
  }
  bubble.addEventListener("click", function () {
    panel.classList.contains("open") ? closePanel() : openPanel();
  });
  closeBtn.addEventListener("click", closePanel);

  // ---- Chat send ---------------------------------------------------------
  composer.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    addMessage("user", text);
    history.push({ role: "user", content: text });
    setBusy(true);

    postJson("/chat", { site: SITE, messages: history.slice(-12) })
      .then(function (data) {
        var reply = (data && data.reply) || "Sorry — I didn't catch that. Could you try again?";
        addMessage("assistant", reply);
        history.push({ role: "assistant", content: reply });
      })
      .catch(function () {
        addMessage(
          "assistant",
          "Sorry — something went wrong on my end. Please try again in a moment, or use the “Leave your number” button and we'll reach out."
        );
      })
      .then(function () { setBusy(false); input.focus(); });
  });

  // ---- Lead form ---------------------------------------------------------
  leadOpenBtn.addEventListener("click", function () {
    leadForm.classList.toggle("open");
    if (leadForm.classList.contains("open")) {
      leadForm.querySelector("#lf-name").focus();
    }
  });

  leadForm.addEventListener("submit", function (e) {
    e.preventDefault();
    leadNote.style.display = "none";
    leadErr.style.display = "none";

    var name = leadForm.querySelector("#lf-name").value.trim();
    var contact = leadForm.querySelector("#lf-contact").value.trim();
    var need = leadForm.querySelector("#lf-need").value.trim();

    if (!name || !contact) {
      leadErr.textContent = "Please add your name and a phone number or email.";
      leadErr.style.display = "block";
      return;
    }

    var send = leadForm.querySelector(".send");
    send.disabled = true;
    send.textContent = "Sending…";

    postJson("/lead", { site: SITE, name: name, contact: contact, need: need })
      .then(function () {
        leadForm.reset();
        leadNote.textContent = "Thanks, " + name.split(" ")[0] + " — we've got it and will reach out soon.";
        leadNote.style.display = "block";
        addMessage("assistant", "Thanks! Your details are in — someone will reach out soon. Anything else I can answer in the meantime?");
      })
      .catch(function () {
        leadErr.textContent = "That didn't go through — please try again, or email us directly.";
        leadErr.style.display = "block";
      })
      .then(function () {
        send.disabled = false;
        send.textContent = "Send";
      });
  });
})();
