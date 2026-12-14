/* Maxelit - auth.js
   Demo authentication (localStorage) + per-user data (bookmarks, attempts, results).
   NOTE: This is a front-end demo store. For production, back it with a real
   authentication service and database - the interfaces below map 1:1. */
'use strict';

(function () {
  const USERS_KEY = 'mx_users';
  const SESSION_KEY = 'mx_session';
  const SESSION_TTL = 7 * 24 * 3600 * 1000; // 7 days
  const ADMIN_EMAIL = 'admin@maxelit.com';
  const ADMIN_PASSWORD = 'Admin@123';

  let users = store.get(USERS_KEY, []);
  let session = store.get(SESSION_KEY, null);
  const listeners = [];

  /* SHA-256 via WebCrypto where available; simple fallback for insecure contexts. */
  async function hash(text) {
    try {
      if (window.crypto && crypto.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) { /* fall through */ }
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = (h * 33) ^ text.charCodeAt(i);
    return 'fb_' + (h >>> 0).toString(16);
  }

  function saveUsers() { store.set(USERS_KEY, users); }

  function seedAdmin() {
    if (!users.some(u => u.email === ADMIN_EMAIL)) {
      // Seed lazily; password hashed on init since hash() is async.
      return hash(ADMIN_PASSWORD).then(pwd => {
        if (!users.some(u => u.email === ADMIN_EMAIL)) {
          users.push({
            id: 'u_admin', name: 'Maxelit Admin', email: ADMIN_EMAIL,
            passwordHash: pwd, role: 'admin', createdAt: Date.now()
          });
          saveUsers();
        }
      });
    }
    return Promise.resolve();
  }

  function validSession() {
    if (!session || !session.userId) return null;
    if (Date.now() - session.ts > SESSION_TTL) { store.remove(SESSION_KEY); session = null; return null; }
    return users.find(u => u.id === session.userId) || null;
  }

  const Auth = {
    ready: null,

    async register({ name, email, password }) {
      email = String(email || '').trim().toLowerCase();
      name = String(name || '').trim();
      if (name.length < 2) throw new Error('Please enter your full name (at least 2 characters).');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Please enter a valid email address.');
      if ((password || '').length < 6) throw new Error('Password must be at least 6 characters.');
      if (users.some(u => u.email === email)) throw new Error('An account with this email already exists. Try logging in.');
      const user = {
        id: 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        name, email, passwordHash: await hash(password), role: 'student', createdAt: Date.now()
      };
      users.push(user); saveUsers();
      session = { userId: user.id, ts: Date.now() }; store.set(SESSION_KEY, session);
      notify(); return user;
    },

    async login(email, password) {
      email = String(email || '').trim().toLowerCase();
      const user = users.find(u => u.email === email);
      if (!user) throw new Error('No account found with this email.');
      const pwd = await hash(password || '');
      if (pwd !== user.passwordHash) throw new Error('Incorrect password. Please try again.');
      session = { userId: user.id, ts: Date.now() }; store.set(SESSION_KEY, session);
      notify(); return user;
    },

    logout() {
      session = null; store.remove(SESSION_KEY);
      notify();
    },

    user() { return validSession(); },
    isLoggedIn() { return !!validSession(); },
    isAdmin() { const u = validSession(); return !!u && u.role === 'admin'; },
    allUsers() { return users.slice(); },

    updateUser(id, patch) {
      const u = users.find(x => x.id === id);
      if (!u) return null;
      Object.assign(u, patch); saveUsers();
      notify(); return u;
    },

    deleteUser(id) {
      const u = validSession();
      if (u && u.id === id) return false; // cannot delete self while logged in
      users = users.filter(x => x.id !== id); saveUsers();
      return true;
    },

    onChange(cb) { listeners.push(cb); }
  };

  function notify() {
    const u = validSession();
    listeners.forEach(cb => { try { cb(u); } catch (e) { console.error(e); } });
  }

  /* ---- Per-user data ---- */
  function userKey(suffix) {
    const u = validSession();
    return u ? 'mx_' + suffix + '_' + u.id : null;
  }

  const UserData = {
    /* Bookmarks */
    getBookmarks() { const k = userKey('bookmarks'); return k ? store.get(k, []) : []; },
    isBookmarked(uid) { return this.getBookmarks().includes(uid); },
    toggleBookmark(uid) {
      const k = userKey('bookmarks'); if (!k) return null;
      let list = store.get(k, []);
      if (list.includes(uid)) list = list.filter(x => x !== uid);
      else list.push(uid);
      store.set(k, list); return list.includes(uid);
    },
    clearBookmarks() { const k = userKey('bookmarks'); if (k) store.set(k, []); },

    /* Attempts: one entry per answered question */
    getAttempts() { const k = userKey('attempts'); return k ? store.get(k, []) : []; },
    addAttempt(entry) {
      const k = userKey('attempts'); if (!k) return;
      const list = store.get(k, []);
      list.push(Object.assign({ ts: Date.now() }, entry));
      if (list.length > 5000) list.splice(0, list.length - 5000);
      store.set(k, list);
    },

    /* Test results */
    getResults() { const k = userKey('results'); return k ? store.get(k, []) : []; },
    addResult(r) {
      const k = userKey('results'); if (!k) return;
      const list = store.get(k, []);
      list.push(Object.assign({ ts: Date.now() }, r));
      store.set(k, list);
    },

    /* Daily streak: consecutive days (ending today/yesterday) with a daily-mode attempt */
    dailyStreak() {
      const days = new Set(this.getAttempts().filter(a => a.mode === 'daily').map(a => dateKeyOf(a.ts)));
      let streak = 0;
      const d = new Date();
      if (!days.has(dateKeyOf(d.getTime()))) d.setDate(d.getDate() - 1); // allow today not done yet
      while (days.has(dateKeyOf(d.getTime()))) { streak++; d.setDate(d.getDate() - 1); }
      return streak;
    }
  };

  Auth.ready = (async function init() {
    await seedAdmin();
    validSession();
    return Auth;
  })();

  window.MX = window.MX || {};
  window.MX.Auth = Auth;
  window.MX.UserData = UserData;
})();
