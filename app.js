/* AI 비서실 대시보드
 * - Google 로그인(GIS) → POST /api/auth/google → 24시간 세션 토큰
 * - 세션은 sessionStorage 에만 저장 (탭을 닫으면 사라짐). 401 이면 로그인 화면으로.
 * - 비밀 키는 이 파일에 없다. 공유 키는 서버와 뮤즈 쪽에만.
 */
(function () {
  'use strict';

  // ── 설정 ────────────────────────────────────────────────────────────────
  var CFG = window.AI_OFFICE_CONFIG || {};
  var RELAY = String(CFG.RELAY_BASE_URL || '').replace(/\/+$/, '');
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || '');

  var SESSION_KEY = 'ai_office_session';
  var TURNS_KEY = 'ai_office_meeting_turns';
  var CLEARED_KEY = 'ai_office_room_cleared_at';

  var POLL_DESK_MS = 25000; // 비서실 지시: 25초
  var POLL_ROOM_MS = 28000; // 에이전트 채팅방: 28초

  var PEOPLE = {
    me: { name: '나', emoji: '🙋', cls: 'me' },
    pickle: { name: '피클 AI', emoji: '🥒', cls: 'pickle' },
    muse: { name: '메타 뮤즈', emoji: '🎭', cls: 'muse' }
  };

  var state = {
    session: null,
    tab: 'desk',
    mode: 'single',
    turns: 4,
    feed: [],
    busy: { desk: false, room: false, send: false },
    timers: { desk: null, room: null },
    acking: false
  };

  // ── DOM ─────────────────────────────────────────────────────────────────
  function $(id) {
    return document.getElementById(id);
  }
  var el = {
    login: $('login-screen'),
    app: $('app-screen'),
    gsi: $('gsi-button'),
    hint: $('login-hint'),
    who: $('who'),
    logout: $('logout-btn'),
    tabs: document.querySelectorAll('.tab'),
    panels: { desk: $('tab-desk'), room: $('tab-room') },
    deskForm: $('desk-form'),
    deskTarget: $('desk-target'),
    deskInput: $('desk-input'),
    deskSend: $('desk-send'),
    deskSync: $('desk-sync'),
    deskCount: $('desk-count'),
    deskList: $('desk-list'),
    roomSync: $('room-sync'),
    roomClear: $('room-clear'),
    roomUndo: $('room-undo'),
    chat: $('chat'),
    chatForm: $('chat-form'),
    chatInput: $('chat-input'),
    chatSend: $('chat-send'),
    modeSingle: $('mode-single'),
    modeMeeting: $('mode-meeting'),
    pills: $('turn-pills'),
    toast: $('toast'),
    banner: $('setup-banner')
  };

  // ── 유틸 ────────────────────────────────────────────────────────────────
  function isConfigured() {
    var relayOk = /^https?:\/\//.test(RELAY) && RELAY.indexOf('PUT_YOUR') === -1;
    var clientOk =
      /\.apps\.googleusercontent\.com$/.test(CLIENT_ID) && CLIENT_ID.indexOf('PUT_YOUR') === -1;
    return relayOk && clientOk;
  }

  function toast(message, ms) {
    el.toast.textContent = message;
    el.toast.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.toast.classList.add('hidden');
    }, ms || 2600);
  }

  function banner(message) {
    if (!message) {
      el.banner.classList.add('hidden');
      return;
    }
    el.banner.textContent = message;
    el.banner.classList.remove('hidden');
  }

  function stripMeetingPrefix(text) {
    return String(text || '').replace(/^\[자동 회의\s*\d+\s*\/\s*\d+\]\s*주제:\s*/, '');
  }

  function timeOf(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  }

  function targetName(source) {
    return source === 'pickle' ? '피클 AI' : '메타 뮤즈';
  }

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  // ── API ─────────────────────────────────────────────────────────────────
  function api(path, options) {
    options = options || {};
    var headers = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.auth !== false && state.session && state.session.token) {
      headers.Authorization = 'Bearer ' + state.session.token;
    }
    return fetch(RELAY + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          if (res.status === 401 && options.auth !== false) {
            signOut('세션이 만료됐어요. 다시 로그인해 주세요.');
            throw new Error('unauthorized');
          }
          if (!res.ok) {
            var err = new Error(
              (data && data.detail) || '요청을 처리하지 못했어요 (' + res.status + ')'
            );
            err.status = res.status;
            err.data = data;
            throw err;
          }
          return data;
        });
    });
  }

  // ── 세션 ────────────────────────────────────────────────────────────────
  function readSession() {
    try {
      var raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.token) return null;
      if (parsed.exp && Date.now() > parsed.exp) {
        sessionStorage.removeItem(SESSION_KEY);
        return null;
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function saveSession(session) {
    state.session = session;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function signOut(message) {
    state.session = null;
    sessionStorage.removeItem(SESSION_KEY);
    stopPolling();
    el.app.classList.add('hidden');
    el.login.classList.remove('hidden');
    if (message) {
      el.hint.textContent = message;
      el.hint.classList.add('warn');
    }
  }

  // ── 로그인 ──────────────────────────────────────────────────────────────
  function waitForGoogle(timeoutMs) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function check() {
        if (window.google && window.google.accounts && window.google.accounts.id) return resolve();
        if (Date.now() - started > (timeoutMs || 12000)) return reject(new Error('gis-timeout'));
        setTimeout(check, 200);
      })();
    });
  }

  function onCredential(response) {
    if (!response || !response.credential) return;
    el.hint.textContent = '확인 중…';
    el.hint.classList.remove('warn');
    api('/api/auth/google', { method: 'POST', auth: false, body: { credential: response.credential } })
      .then(function (data) {
        saveSession({
          token: data.token,
          email: data.email,
          name: data.name || '',
          exp: Date.now() + (data.expires_in || 86400) * 1000
        });
        enterApp();
      })
      .catch(function (err) {
        if (err.status === 403) {
          el.hint.textContent = '이 계정은 허용 목록에 없어요. 서버의 ALLOWED_EMAILS 를 확인해 주세요.';
        } else if (err.status === 401) {
          el.hint.textContent = 'Google 인증에 실패했어요. 다시 시도해 주세요.';
        } else {
          el.hint.textContent = '서버에 연결하지 못했어요. RELAY_BASE_URL 과 Render 상태를 확인해 주세요.';
        }
        el.hint.classList.add('warn');
      });
  }

  function setupLogin() {
    if (!isConfigured()) {
      el.gsi.classList.add('hidden');
      el.hint.textContent =
        'config.js 에 값 2개를 넣어 주세요 — ① GOOGLE_CLIENT_ID ② RELAY_BASE_URL';
      el.hint.classList.add('warn');
      banner(
        '설정이 아직 비어 있어요. 저장소의 config.js 에 GOOGLE_CLIENT_ID 와 RELAY_BASE_URL 을 넣으면 로그인 버튼이 나타납니다.'
      );
      return;
    }
    waitForGoogle()
      .then(function () {
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: onCredential,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: 'popup'
        });
        window.google.accounts.id.renderButton(el.gsi, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          logo_alignment: 'left',
          locale: 'ko',
          width: 280
        });
      })
      .catch(function () {
        el.hint.textContent =
          'Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인하거나 새로고침해 주세요.';
        el.hint.classList.add('warn');
      });
  }

  // ── 화면 전환 ───────────────────────────────────────────────────────────
  function enterApp() {
    el.login.classList.add('hidden');
    el.app.classList.remove('hidden');
    el.who.textContent = state.session.email || '';
    el.who.title = state.session.email || '';
    banner('');
    setTab('desk');
    loadDesk();
    loadRoom();
    startPolling();
  }

  function setTab(name) {
    state.tab = name;
    Array.prototype.forEach.call(el.tabs, function (btn) {
      var on = btn.getAttribute('data-tab') === name;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    el.panels.desk.classList.toggle('hidden', name !== 'desk');
    el.panels.room.classList.toggle('hidden', name !== 'room');
    if (name === 'room') {
      scrollChatToBottom();
      loadRoom();
    } else {
      loadDesk();
    }
  }

  // ── 폴링 ────────────────────────────────────────────────────────────────
  function startPolling() {
    stopPolling();
    state.timers.desk = setInterval(function () {
      if (!document.hidden) loadDesk();
    }, POLL_DESK_MS);
    state.timers.room = setInterval(function () {
      if (!document.hidden) loadRoom();
    }, POLL_ROOM_MS);
  }

  function stopPolling() {
    clearInterval(state.timers.desk);
    clearInterval(state.timers.room);
    state.timers.desk = null;
    state.timers.room = null;
  }

  function syncLabel(node, ok, text) {
    node.textContent = text;
    node.classList.toggle('ok', !!ok);
  }

  // ── 탭 1: 비서실 지시 ───────────────────────────────────────────────────
  function loadDesk() {
    if (!state.session || state.busy.desk) return;
    state.busy.desk = true;
    api('/api/agent-chat/feed?limit=80')
      .then(function (data) {
        state.feed = data.items || [];
        renderDesk();
        syncLabel(el.deskSync, true, '방금 동기화 · 25초마다 새로고침');
        ackPendingInstructions();
      })
      .catch(function (err) {
        if (err.message !== 'unauthorized') syncLabel(el.deskSync, false, '동기화 실패 · 잠시 후 재시도');
      })
      .then(function () {
        state.busy.desk = false;
      });
  }

  function deskItems() {
    return state.feed
      .filter(function (item) {
        var direct = item.source === 'web' || item.source === 'pickle';
        var firstTurn = item.turn_index === null || item.turn_index === undefined || item.turn_index === 1;
        return direct && firstTurn;
      })
      .sort(function (a, b) {
        return String(b.created_at).localeCompare(String(a.created_at));
      });
  }

  function renderDesk() {
    var items = deskItems();
    el.deskCount.textContent = String(items.length);
    el.deskList.textContent = '';
    if (!items.length) {
      el.deskList.appendChild(node('li', 'empty', '아직 보낸 지시가 없어요.'));
      return;
    }
    items.forEach(function (item) {
      var li = node('li', 'desk-item');
      var top = node('div', 'desk-top');
      top.appendChild(node('span', 'target-badge ' + (item.source === 'pickle' ? 'pickle' : 'muse'), targetName(item.source)));
      top.appendChild(node('time', 'time', timeOf(item.created_at)));
      top.appendChild(
        node(
          'span',
          'state-badge ' + (item.status === 'done' ? 'done' : 'pending'),
          item.status === 'done' ? '완료' : '대기'
        )
      );
      li.appendChild(top);
      li.appendChild(node('p', 'desk-msg', stripMeetingPrefix(item.message)));

      if (item.reply) {
        var reply = node('div', 'desk-reply');
        reply.appendChild(node('span', 'reply-name', targetName(item.source) + ' 답변'));
        reply.appendChild(node('p', '', item.reply));
        li.appendChild(reply);
      } else {
        li.appendChild(node('div', 'desk-wait', '다음 답변을 기다려요'));
      }
      el.deskList.appendChild(li);
    });
  }

  function ackPendingInstructions() {
    if (state.acking || !state.session) return;
    var ids = state.feed
      .filter(function (item) {
        return item.status === 'pending' && !item.acked && (item.source === 'web' || item.source === 'pickle');
      })
      .map(function (item) {
        return item.id;
      });
    if (!ids.length) return;
    state.acking = true;
    api('/api/muse-chat/ack', { method: 'POST', body: { ids: ids } })
      .then(function () {
        state.feed.forEach(function (item) {
          if (ids.indexOf(item.id) !== -1) item.acked = true;
        });
      })
      .catch(function () {
        /* ack 실패는 조용히 넘어간다 (다음 폴링에서 다시 시도) */
      })
      .then(function () {
        state.acking = false;
      });
  }

  function sendDesk(event) {
    event.preventDefault();
    var text = el.deskInput.value.trim();
    if (!text) {
      el.deskInput.focus();
      return;
    }
    el.deskSend.disabled = true;
    api('/api/muse-chat/send', {
      method: 'POST',
      body: { message: text, source: el.deskTarget.value, meeting_turns: 1 }
    })
      .then(function () {
        el.deskInput.value = '';
        toast(el.deskTarget.value === 'pickle' ? '피클에게 지시를 넣었어요 (5분 안에 확인)' : '뮤즈에게 지시를 넣었어요 (60초 안에 답변)');
        loadDesk();
      })
      .catch(function (err) {
        if (err.message !== 'unauthorized') toast(err.message || '보내지 못했어요');
      })
      .then(function () {
        el.deskSend.disabled = false;
      });
  }

  // ── 탭 2: 에이전트 채팅방 ───────────────────────────────────────────────
  function loadRoom() {
    if (!state.session || state.busy.room) return;
    state.busy.room = true;
    api('/api/agent-chat/feed?limit=80')
      .then(function (data) {
        state.feed = data.items || [];
        renderRoom();
        syncLabel(el.roomSync, true, '방금 동기화 · 28초마다 새로고침');
      })
      .catch(function (err) {
        if (err.message !== 'unauthorized') syncLabel(el.roomSync, false, '동기화 실패 · 잠시 후 재시도');
      })
      .then(function () {
        state.busy.room = false;
      });
  }

  function meetingBadgeText(item) {
    var n = item.turn_index || 1;
    var max = item.max_turns || n;
    var who = targetName(item.source);
    return '🤝 회의 ' + n + '/' + max + ' · ' + who + '에게 ' + (item.status === 'pending' ? '전달 중' : '전달 완료');
  }

  function bubbleFor(person, text, item) {
    var msg = node('div', 'msg ' + person.cls);
    msg.appendChild(node('div', 'avatar', person.emoji));
    var body = node('div', 'msg-body');
    body.appendChild(node('div', 'msg-name', person.name));
    var bubble = node('div', 'msg-bubble');
    bubble.appendChild(node('p', '', text));
    var meta = node('div', 'msg-meta');
    if (item && item.meeting_id && item.turn_index) {
      meta.appendChild(node('span', 'badge', '회의 ' + item.turn_index + '/' + (item.max_turns || item.turn_index)));
    }
    meta.appendChild(node('time', '', timeOf(item && item.created_at)));
    bubble.appendChild(meta);
    body.appendChild(bubble);
    msg.appendChild(body);
    return { msg: msg, body: body };
  }

  function renderRoom() {
    var clearedAt = sessionStorage.getItem(CLEARED_KEY);
    var items = state.feed.filter(function (item) {
      return !clearedAt || String(item.created_at) > clearedAt;
    });
    var atBottom = isNearBottom();
    el.chat.textContent = '';

    if (!items.length) {
      el.chat.appendChild(
        node('p', 'chat-empty', clearedAt ? '정리했어요. 새 대화부터 보여요.' : '아직 대화가 없어요. 아래에서 첫 질문을 보내 보세요.')
      );
    }

    items.forEach(function (item) {
      var isRelayTurn = item.turn_index !== null && item.turn_index !== undefined && item.turn_index >= 2;
      if (isRelayTurn) {
        // 턴 2+ 의 중계 프롬프트는 노란 말풍선 대신 가운데 뱃지로 접는다.
        var wrap = node('div', 'meeting-badge');
        wrap.appendChild(node('span', '', meetingBadgeText(item)));
        el.chat.appendChild(wrap);
        // 그 턴의 답변(피클/뮤즈)은 제 주인 말풍선으로 보여 준다.
        if (item.reply) {
          var owner = item.source === 'pickle' ? PEOPLE.pickle : PEOPLE.muse;
          el.chat.appendChild(
            bubbleFor(owner, item.reply, {
              created_at: item.replied_at,
              meeting_id: item.meeting_id,
              turn_index: item.turn_index,
              max_turns: item.max_turns
            }).msg
          );
        }
        return;
      }

      var mine = bubbleFor(PEOPLE.me, stripMeetingPrefix(item.message), item);
      mine.msg.classList.add('right');
      el.chat.appendChild(mine.msg);

      if (item.reply) {
        var speaker = item.source === 'pickle' ? PEOPLE.pickle : PEOPLE.muse;
        var answer = bubbleFor(speaker, item.reply, {
          created_at: item.replied_at,
          meeting_id: item.meeting_id,
          turn_index: item.turn_index,
          max_turns: item.max_turns
        });
        el.chat.appendChild(answer.msg);
      } else {
        var status = node('div', 'msg-status');
        status.appendChild(node('span', '', '다음 답변을 기다려요'));
        var dots = node('span', 'dots');
        dots.appendChild(node('i'));
        dots.appendChild(node('i'));
        dots.appendChild(node('i'));
        status.appendChild(dots);
        mine.body.appendChild(status);
      }
    });

    updateRoomTools(clearedAt);
    if (atBottom) scrollChatToBottom();
  }

  function isNearBottom() {
    if (!el.chat) return true;
    return el.chat.scrollHeight - el.chat.scrollTop - el.chat.clientHeight < 120;
  }

  function scrollChatToBottom() {
    if (!el.chat) return;
    requestAnimationFrame(function () {
      el.chat.scrollTop = el.chat.scrollHeight;
    });
  }

  function updateRoomTools(clearedAt) {
    el.roomUndo.classList.toggle('hidden', !clearedAt);
  }

  function clearRoom() {
    sessionStorage.setItem(CLEARED_KEY, new Date().toISOString());
    renderRoom();
    toast('지금까지 대화를 정리했어요. 되돌리기로 복구할 수 있어요.');
  }

  function undoClear() {
    sessionStorage.removeItem(CLEARED_KEY);
    renderRoom();
    toast('정리를 되돌렸어요.');
  }

  // ── 입력창(회의 모드) ───────────────────────────────────────────────────
  function setMode(mode) {
    state.mode = mode;
    var meeting = mode === 'meeting';
    el.modeSingle.classList.toggle('active', !meeting);
    el.modeMeeting.classList.toggle('active', meeting);
    el.modeSingle.setAttribute('aria-pressed', String(!meeting));
    el.modeMeeting.setAttribute('aria-pressed', String(meeting));
    el.pills.classList.toggle('hidden', !meeting);
    updatePlaceholder();
  }

  function setTurns(turns) {
    state.turns = turns;
    sessionStorage.setItem(TURNS_KEY, String(turns));
    Array.prototype.forEach.call(el.pills.querySelectorAll('.pill'), function (pill) {
      var on = Number(pill.getAttribute('data-turns')) === turns;
      pill.classList.toggle('active', on);
      pill.setAttribute('aria-pressed', String(on));
    });
    updatePlaceholder();
  }

  function updatePlaceholder() {
    if (state.mode === 'meeting') {
      el.chatInput.placeholder =
        state.turns + '턴 자동 회의로 보낼 주제를 입력하세요 — 뮤즈가 시작하고 피클과 번갈아 답해요';
    } else {
      el.chatInput.placeholder = '메타 뮤즈에게 1회 질문을 입력하세요';
    }
  }

  function sendChat(event) {
    if (event) event.preventDefault();
    var text = el.chatInput.value.trim();
    if (!text) {
      el.chatInput.focus();
      return;
    }
    var meeting = state.mode === 'meeting';
    var body = { message: text, source: 'web', meeting_turns: meeting ? state.turns : 1 };
    if (meeting) body.topic = text.slice(0, 200);

    el.chatSend.disabled = true;
    api('/api/muse-chat/send', { method: 'POST', body: body })
      .then(function () {
        el.chatInput.value = '';
        el.chatInput.style.height = 'auto';
        toast(meeting ? '자동 회의를 시작했어요 (' + state.turns + '턴)' : '질문을 보냈어요');
        loadRoom();
        loadDesk();
      })
      .catch(function (err) {
        if (err.message !== 'unauthorized') toast(err.message || '보내지 못했어요');
      })
      .then(function () {
        el.chatSend.disabled = false;
      });
  }

  function autoGrow() {
    el.chatInput.style.height = 'auto';
    el.chatInput.style.height = Math.min(el.chatInput.scrollHeight, 140) + 'px';
  }

  // ── 이벤트 ──────────────────────────────────────────────────────────────
  function bind() {
    Array.prototype.forEach.call(el.tabs, function (btn) {
      btn.addEventListener('click', function () {
        setTab(btn.getAttribute('data-tab'));
      });
    });

    el.deskForm.addEventListener('submit', sendDesk);
    el.deskInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) sendDesk(event);
    });

    el.chatForm.addEventListener('submit', sendChat);
    el.chatInput.addEventListener('input', autoGrow);
    el.chatInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendChat(event);
      }
    });

    el.modeSingle.addEventListener('click', function () {
      setMode('single');
    });
    el.modeMeeting.addEventListener('click', function () {
      setMode('meeting');
    });
    Array.prototype.forEach.call(el.pills.querySelectorAll('.pill'), function (pill) {
      pill.addEventListener('click', function () {
        setTurns(Number(pill.getAttribute('data-turns')));
      });
    });

    el.roomClear.addEventListener('click', clearRoom);
    el.roomUndo.addEventListener('click', undoClear);
    el.logout.addEventListener('click', function () {
      signOut('로그아웃했어요.');
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.session) {
        if (state.tab === 'room') loadRoom();
        else loadDesk();
      }
    });
  }

  // ── 시작 ────────────────────────────────────────────────────────────────
  function init() {
    bind();
    setTurns(Number(sessionStorage.getItem(TURNS_KEY)) || 4);
    setMode('single');
    updateRoomTools(sessionStorage.getItem(CLEARED_KEY));

    state.session = readSession();
    if (state.session) {
      enterApp();
    } else {
      setupLogin();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
