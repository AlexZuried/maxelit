/* Tilexam - daily.js
   Daily practice set: 5 deterministic questions per calendar day,
   streak tracking and a last-7-days strip. Draws from the general banks
   plus the latest JEE Main year (one lazy chunk fetch, cached in memory). */
'use strict';

(function () {
  const { $, todayStr, dateKeyOf, seededPick } = MX;
  const { icon, emptyState } = MX.UI;

  function last7Strip() {
    const days = MX.UserData.dailyDays(); // F5: includes guest local days
    const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let html = '';
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = dateKeyOf(d.getTime());
      const done = days.has(key);
      const today = key === todayStr();
      html += '<div class="day-cell' + (done ? ' done' : '') + (today ? ' today' : '') + '">' +
        labels[d.getDay()] + '<br>' + d.getDate() + '</div>';
    }
    return '<div class="week-strip">' + html + '</div>';
  }

  function init() {
    Promise.all([MX.Bank.ready, MX.Auth.ready]).then(async () => {
      const root = $('#daily-root');
      const date = new Date();
      const dateLabel = MX.fmtDate(date.getTime());
      $('#daily-date').textContent = dateLabel;

      const streak = MX.UserData.dailyStreak();
      $('#daily-streak').innerHTML = icon('fire', 16) + ' <b>' + streak + '</b>-day streak' +
        (streak >= 3 ? ' - keep it burning!' : ' - build the habit!');

      // mix the general banks with the latest JEE Main year
      let bank = MX.Bank.all();
      const jeeYears = MX.Bank.years('JEE Main');
      if (jeeYears.length) {
        try { await MX.Bank.loadYear('JEE Main', jeeYears[0]); } catch (e) { console.warn(e); }
        bank = MX.Bank.filter({ exam: 'JEE Main', year: jeeYears[0] })
          .concat(MX.Bank.filter({}).filter(q => q.exam !== 'JEE Main'));
      }
      if (!bank.length) {
        root.innerHTML = emptyState('calendar', 'No questions in the bank yet', 'Add questions via the admin panel to unlock daily sets.');
        return;
      }

      const questions = seededPick(bank, 5, 'daily-' + todayStr());
      root.innerHTML = '<div id="daily-session"></div>';

      const session = new MX.PracticeSession({
        questions,
        mode: 'daily',
        title: "Today's challenge · " + dateLabel,
        subtitle: '5 questions, mixed exams',
        sessionId: 'daily-' + todayStr() // F1: a refresh keeps today's answers
      });
      session.mount($('#daily-session'));

      $('#daily-strip').innerHTML = last7Strip();
    });
  }

  if (document.body.dataset.page === 'daily') document.addEventListener('DOMContentLoaded', init);
})();
