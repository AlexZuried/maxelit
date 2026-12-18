/* Update handler: incoming messages.
   /start and /practice reply with the Mini App button; other text gets a   short hint. The bot token is NOT in this code - api.* calls run on   Telegram's own infrastructure with the platform's own credentials. */
import { api } from 'sdk';
/* Must match the Mini App URL set in BotFather (step 6 of docs/telegram.md). */const MINI_APP_URL = 'https://maxelit.pages.dev/tg.html';
const APP_KEYBOARD = {  inline_keyboard: [[    { text: 'Open practice - 8 questions per page', web_app: { url: MINI_APP_URL } }  ]]};
export default async function (message) {  const chatId = message.chat.id;  const text = (message.text || '').trim();  const lower = text.toLowerCase();
  if (lower.startsWith('/start') || lower.startsWith('/practice')) {    await api.sendMessage({      chat_id: chatId,      text: 'Welcome to Maxelit! Practice JEE Main, JEE Advanced and NEET questions - 8 per page, right inside Telegram.',      reply_markup: APP_KEYBOARD    });    return;  }
  if (text) {    await api.sendMessage({      chat_id: chatId,      text: 'Use /practice to open the question feed, or the button below.',      reply_markup: APP_KEYBOARD    });  }}