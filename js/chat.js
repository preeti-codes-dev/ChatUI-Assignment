/**
 * AI Assistant — chat.js
 * Features:
 *  - localStorage persistence: all sessions survive page refresh
 *  - Sidebar shows real past chats, click to reload them
 *  - File attach with preview
 *  - History only saved when session has actual messages
 *  - New Chat resets cleanly without polluting history
 */

$(document).ready(function () {

  /* ============================================================
     CONSTANTS & STORAGE KEYS
  ============================================================ */
  const STORAGE_SESSIONS = 'ai_chat_sessions';   // array of session objects
  const STORAGE_ACTIVE   = 'ai_chat_active_id';  // currently viewed session id
  const STORAGE_THEME    = 'ai_chat_theme';

  /* ============================================================
     STATE
  ============================================================ */
  let isDark           = localStorage.getItem(STORAGE_THEME) !== 'light';
  let isFirstMessage   = true;   // welcome screen visible?
  let isTyping         = false;
  let pendingFiles     = [];
  let activeSessionId  = null;   // id of session currently displayed

  /* ============================================================
     SESSION SCHEMA
     session = {
       id        : string (timestamp),
       title     : string (first user message, truncated),
       createdAt : ISO string,
       messages  : [ { sender:'user'|'ai', text:string, time:string, ts:number } ]
     }
  ============================================================ */

  /* ============================================================
     STORAGE HELPERS
  ============================================================ */
  function loadSessions() {
    try { return JSON.parse(localStorage.getItem(STORAGE_SESSIONS)) || []; }
    catch (e) { return []; }
  }

  function saveSessions(sessions) {
    localStorage.setItem(STORAGE_SESSIONS, JSON.stringify(sessions));
  }

  function getSession(id) {
    return loadSessions().find(s => s.id === id) || null;
  }

  function upsertSession(session) {
    const all = loadSessions();
    const idx = all.findIndex(s => s.id === session.id);
    if (idx >= 0) all[idx] = session;
    else all.unshift(session);
    saveSessions(all);
  }

  function deleteSession(id) {
    const all = loadSessions().filter(s => s.id !== id);
    saveSessions(all);
  }

  function createSession(firstMessage) {
    return {
      id        : Date.now().toString(),
      title     : firstMessage.length > 34 ? firstMessage.substring(0, 34) + '…' : firstMessage,
      createdAt : new Date().toISOString(),
      messages  : []
    };
  }

  /* ============================================================
     THEME
  ============================================================ */
  applyTheme();
  function applyTheme() {
    $('html').attr('data-theme', isDark ? 'dark' : 'light');
    $('#themeIcon').removeClass('fa-sun fa-moon').addClass(isDark ? 'fa-sun' : 'fa-moon');
    localStorage.setItem(STORAGE_THEME, isDark ? 'dark' : 'light');
  }
  $('#themeToggle').on('click', function () { isDark = !isDark; applyTheme(); });

  /* ============================================================
     MOCK AI RESPONSES
  ============================================================ */
  const aiResponses = [
    "Here's a helpful code example:\n\n```js\nconst greeting = (name) => {\n  return `Hello, ${name}!`;\n};\ngreeting('Developer');\n```\n\nLet me know if you'd like me to explain any part further!",
    "Great question! Here's what I'd suggest:\n\n**Key points:**\n- Start with the fundamentals\n- Practice with small examples\n- Use official documentation as your reference\n\nWould you like me to go deeper?",
    "I can help with that! Here's a breakdown:\n\n1. **Plan** — define your requirements clearly\n2. **Build** — write the simplest solution first\n3. **Refine** — optimize after it works\n4. **Test** — verify edge cases\n\nThis works for most development tasks.",
    "Sure! The concept is widely used in modern development. Generally *readability* should take priority over cleverness.\n\nFeel free to ask follow-up questions!",
    "Absolutely! Let me walk you through this step by step.\n\nUnderstand the core principle first, then apply it in progressively complex scenarios.",
    "That's a classic problem with elegant solutions:\n\n- For **speed**: hash map approach — O(n)\n- For **memory**: in-place algorithm — O(1)\n- For **simplicity**: naive approach for small inputs\n\nWhich matters most for your use case?",
    "The pattern you're describing is called *separation of concerns* — each module should do **one thing well**. This makes code easier to test, debug, and extend.",
    "That's exactly where **DRY (Don't Repeat Yourself)** principles apply. Extract repeated logic into reusable functions.",
    "The short answer: *it depends*. For most cases, the simpler solution wins. For performance-critical code, benchmark with real data first.",
    "I'd recommend starting with a working implementation:\n\n```python\ndef solve(input_data):\n    # Step 1: validate\n    # Step 2: process\n    # Step 3: return result\n    pass\n```\n\nWant me to fill this in for your use case?",
  ];

  /* ============================================================
     HELPERS
  ============================================================ */
  function getTime() {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatDate(isoStr) {
    const d = new Date(isoStr);
    const now = new Date();
    const diff = now - d;
    const dayMs = 86400000;
    if (diff < dayMs && d.getDate() === now.getDate()) return 'Today';
    if (diff < 2 * dayMs) return 'Yesterday';
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  function formatText(text) {
    let s = text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    s = s.replace(/```[\w]*\n?([\s\S]*?)```/g, (_,c) => '<pre><code>'+c.trim()+'</code></pre>');
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\*(.+?)\*/g, '<em>$1</em>');
    s = s.replace(/\n/g, '<br>');
    return s;
  }

  function scrollToBottom(smooth) {
    const el = document.getElementById('messagesSection');
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }

  function showTyping() { $('#typingIndicator').fadeIn(180); scrollToBottom(true); }
  function hideTyping()  { $('#typingIndicator').fadeOut(150); }

  function updateSendBtn() {
    const hasText  = $('#messageInput').val().trim().length > 0;
    const hasFiles = pendingFiles.length > 0;
    $('#sendBtn').prop('disabled', !(hasText || hasFiles));
  }

  /* ============================================================
     SIDEBAR — RENDER ALL SESSIONS
  ============================================================ */
  function renderSidebar() {
    const sessions = loadSessions();
    $('#historyList').empty();

    if (sessions.length === 0) {
      $('#historyList').append('<li class="history-empty">No past chats yet</li>');
      return;
    }

    // Group by date
    const groups = {};
    sessions.forEach(function (s) {
      const label = formatDate(s.createdAt);
      if (!groups[label]) groups[label] = [];
      groups[label].push(s);
    });

    Object.keys(groups).forEach(function (dateLabel) {
      // Date group header
      $('#historyList').append(`<li class="history-date-label">${dateLabel}</li>`);

      groups[dateLabel].forEach(function (s) {
        const isActive = s.id === activeSessionId;
        const $item = $(`
          <li class="history-item ${isActive ? 'active' : ''}" data-id="${s.id}">
            <div class="h-dot"></div>
            <span class="h-title" title="${s.title}">${s.title}</span>
            <button class="h-delete" data-id="${s.id}" title="Delete chat">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </li>
        `);

        // Click to load session
        $item.on('click', function (e) {
          if ($(e.target).closest('.h-delete').length) return;
          loadSessionIntoView(s.id);
          closeSidebar();
        });

        $('#historyList').append($item);
      });
    });

    // Delete button
    $(document).off('click.hdelete').on('click.hdelete', '.h-delete', function (e) {
      e.stopPropagation();
      const id = $(this).data('id');
      if (!confirm('Delete this chat?')) return;
      deleteSession(id);
      if (activeSessionId === id) {
        startNewChat();
      } else {
        renderSidebar();
      }
    });
  }

  /* ============================================================
     LOAD A PAST SESSION INTO VIEW
  ============================================================ */
  function loadSessionIntoView(id) {
    const session = getSession(id);
    if (!session) return;

    activeSessionId = id;
    localStorage.setItem(STORAGE_ACTIVE, id);

    // Clear UI
    $('#welcomeScreen').remove();
    $('#messagesContainer').empty();
    isFirstMessage = false;
    isTyping       = false;

    // Render all saved messages (no animation for history)
    session.messages.forEach(function (msg) {
      renderMessageDOM(msg.text, msg.sender, null, msg.time, false);
    });

    scrollToBottom(false);
    renderSidebar();
    $('#messageInput').focus();
  }

  /* ============================================================
     RENDER A MESSAGE ROW INTO DOM
     (shared by addMessage + loadSessionIntoView)
  ============================================================ */
  const fileIconMap = {
    pdf:'fa-file-pdf', doc:'fa-file-word', docx:'fa-file-word',
    csv:'fa-file-csv', txt:'fa-file-lines'
  };

  function renderMessageDOM(text, sender, attachments, timeStr, animate) {
    const isUser = sender === 'user';
    const time   = timeStr || getTime();

    const avatarHTML = isUser
      ? '<div class="user-avatar-msg">U</div>'
      : '<div class="ai-avatar-msg"><span>AI</span></div>';

    // Attachments
    let attHTML = '';
    if (attachments && attachments.length) {
      attHTML = '<div class="msg-attachments">';
      attachments.forEach(function (f) {
        if (f.type === 'image') {
          attHTML += `<div class="att-item att-image"><img src="${f.dataUrl}" alt="${f.name}" /><span>${f.name}</span></div>`;
        } else {
          const ext  = f.name.split('.').pop().toLowerCase();
          const icon = fileIconMap[ext] || 'fa-file';
          attHTML += `<div class="att-item att-file"><i class="fa-solid ${icon}"></i><div><span class="att-fname">${f.name}</span><span class="att-fsize">${f.size}</span></div></div>`;
        }
      });
      attHTML += '</div>';
    }

    const bubbleInner = attHTML + (text ? formatText(text) : '');

    const $row = $(`
      <div class="msg-row ${isUser ? 'user-row' : 'ai-row'} ${animate ? 'animate-in' : ''}">
        ${avatarHTML}
        <div class="msg-content">
          <div class="msg-bubble">${bubbleInner}</div>
          <div class="msg-time">${time}</div>
        </div>
      </div>
    `);

    $('#messagesContainer').append($row);
    return $row;
  }

  /* ============================================================
     ADD MESSAGE (live sending — also persists to localStorage)
  ============================================================ */
  function addMessage(text, sender, attachments) {
    const time = getTime();
    renderMessageDOM(text, sender, attachments, time, true);
    scrollToBottom(true);

    // Persist to active session
    if (activeSessionId) {
      const sessions = loadSessions();
      const session  = sessions.find(s => s.id === activeSessionId);
      if (session) {
        session.messages.push({ sender, text, time, ts: Date.now() });
        saveSessions(sessions);
      }
    }
  }

  /* ============================================================
     ATTACHMENT PREVIEW BAR
  ============================================================ */
  function renderAttachmentPreviews() {
    $('#attachPreviewBar').remove();
    if (!pendingFiles.length) return;

    let html = '<div id="attachPreviewBar">';
    pendingFiles.forEach(function (f, i) {
      if (f.type === 'image') {
        html += `<div class="pre-att-item">
          <img src="${f.dataUrl}" alt="${f.name}" />
          <button class="pre-att-remove" data-index="${i}"><i class="fa-solid fa-xmark"></i></button>
          <span class="pre-att-name">${f.name}</span>
        </div>`;
      } else {
        const ext  = f.name.split('.').pop().toLowerCase();
        const icon = fileIconMap[ext] || 'fa-file';
        html += `<div class="pre-att-item pre-att-file">
          <i class="fa-solid ${icon}"></i>
          <span class="pre-att-name">${f.name}</span>
          <span class="pre-att-size">${f.size}</span>
          <button class="pre-att-remove" data-index="${i}"><i class="fa-solid fa-xmark"></i></button>
        </div>`;
      }
    });
    html += '</div>';
    $('.input-area-wrapper').prepend(html);
  }

  $(document).on('click', '.pre-att-remove', function (e) {
    e.stopPropagation();
    pendingFiles.splice(parseInt($(this).data('index')), 1);
    renderAttachmentPreviews();
    updateSendBtn();
  });

  /* ============================================================
     FILE ATTACH
  ============================================================ */
  $('#attachBtn').on('click', function () { $('#fileInput').val('').trigger('click'); });

  $('#fileInput').on('change', function () {
    const files = Array.from(this.files);
    if (!files.length) return;
    let done = 0;

    files.forEach(function (file) {
      const sizeMB  = file.size < 1048576
        ? (file.size / 1024).toFixed(0) + ' KB'
        : (file.size / 1048576).toFixed(1) + ' MB';
      const isImage = file.type.startsWith('image/');

      if (isImage) {
        const reader = new FileReader();
        reader.onload = function (e) {
          pendingFiles.push({ name: file.name, size: sizeMB, type: 'image', dataUrl: e.target.result });
          if (++done === files.length) { renderAttachmentPreviews(); updateSendBtn(); }
        };
        reader.readAsDataURL(file);
      } else {
        pendingFiles.push({ name: file.name, size: sizeMB, type: 'file', dataUrl: null });
        if (++done === files.length) { renderAttachmentPreviews(); updateSendBtn(); }
      }
    });
  });

  /* ============================================================
     SEND MESSAGE
  ============================================================ */
  function sendMessage() {
    const $input = $('#messageInput');
    const text   = $input.val().trim();
    const files  = pendingFiles.slice();

    if ((!text && !files.length) || isTyping) return;
    isTyping = true;

    // First message → create & save new session, hide welcome
    if (isFirstMessage) {
      isFirstMessage = false;
      $('#welcomeScreen').fadeOut(200, function () { $(this).remove(); });

      const label   = text || (files[0] ? files[0].name : 'Attachment');
      const session = createSession(label);
      activeSessionId = session.id;
      localStorage.setItem(STORAGE_ACTIVE, session.id);
      upsertSession(session);
      renderSidebar();
    }

    addMessage(text, 'user', files);

    // Clear
    $input.val('').trigger('input');
    pendingFiles = [];
    renderAttachmentPreviews();
    $('#sendBtn').prop('disabled', true);

    // AI response
    const delay = 900 + Math.random() * 900;
    showTyping();

    setTimeout(function () {
      hideTyping();
      const resp = (!text && files.length)
        ? `I've received your file${files.length > 1 ? 's' : ''} — **${files.map(f => f.name).join(', ')}**. What would you like me to do with ${files.length > 1 ? 'them' : 'it'}?`
        : aiResponses[Math.floor(Math.random() * aiResponses.length)];
      addMessage(resp, 'ai');
      isTyping = false;
    }, delay);
  }

  /* ============================================================
     INPUT EVENTS
  ============================================================ */
  $('#messageInput').on('input', function () {
    updateSendBtn();
    this.style.height = 'auto';
    this.style.height = Math.min(this.scrollHeight, 180) + 'px';
  });

  $('#messageInput').on('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });

  $('#sendBtn').on('click', sendMessage);

  /* ============================================================
     SUGGESTION CARDS
  ============================================================ */
  $(document).on('click', '.suggestion-card', function () {
    const text = $(this).data('text');
    if (text) { $('#messageInput').val(text).trigger('input'); sendMessage(); }
  });

  /* ============================================================
     NEW CHAT — resets UI, does NOT touch history
  ============================================================ */
  function startNewChat() {
    $('#messagesContainer').empty();
    isFirstMessage  = true;
    isTyping        = false;
    activeSessionId = null;
    pendingFiles    = [];
    renderAttachmentPreviews();
    localStorage.removeItem(STORAGE_ACTIVE);

    // Deactivate all sidebar items
    $('.history-item').removeClass('active');
    renderSidebar();

    // Rebuild welcome screen if removed
    if (!$('#welcomeScreen').length) {
      const $welcome = $(`
        <div class="welcome-screen" id="welcomeScreen">
          <h1 class="welcome-heading">How can I help?</h1>
          <p class="welcome-sub">Ask me anything or choose from suggestions below to get started</p>
          <div class="suggestions-grid">
            <div class="suggestion-card" data-text="Help me brainstorm ideas for a new project">
              <div class="card-icon-wrap"><i class="fa-regular fa-lightbulb"></i></div>
              <div class="card-text"><h6>Brainstorm</h6><p>Help me brainstorm ideas for…</p></div>
            </div>
            <div class="suggestion-card" data-text="Help me write code for a Python function">
              <div class="card-icon-wrap"><i class="fa-solid fa-code"></i></div>
              <div class="card-text"><h6>Code Help</h6><p>Help me write code for…</p></div>
            </div>
            <div class="suggestion-card" data-text="Explain how machine learning works">
              <div class="card-icon-wrap"><i class="fa-solid fa-star-of-life"></i></div>
              <div class="card-text"><h6>Explain</h6><p>Explain how to…</p></div>
            </div>
            <div class="suggestion-card" data-text="Write a great cover letter for a software engineer position">
              <div class="card-icon-wrap"><i class="fa-solid fa-pen-nib"></i></div>
              <div class="card-text"><h6>Write</h6><p>Write a great…</p></div>
            </div>
          </div>
        </div>
      `);
      $('#messagesSection').prepend($welcome);
    }

    $('#messageInput').val('').trigger('input').focus();
    closeSidebar();
  }

  $('#newChatBtn').on('click', startNewChat);

  /* ============================================================
     SIDEBAR MOBILE
  ============================================================ */
  function openSidebar()  {
    $('#sidebar').addClass('open');
    $('#sidebarOverlay').addClass('active').show();
  }
  function closeSidebar() {
    $('#sidebar').removeClass('open');
    $('#sidebarOverlay').removeClass('active');
    setTimeout(() => $('#sidebarOverlay').hide(), 300);
  }
  $('#hamburgerBtn').on('click', openSidebar);
  $('#sidebarOverlay').on('click', closeSidebar);

  /* ============================================================
     INIT — on page load, restore last session OR show welcome
  ============================================================ */
  (function init() {
    renderSidebar();

    const lastId = localStorage.getItem(STORAGE_ACTIVE);
    if (lastId && getSession(lastId)) {
      // Restore last active session
      loadSessionIntoView(lastId);
    } else {
      // Fresh welcome screen
      $('#messageInput').focus();
    }
  })();

});
