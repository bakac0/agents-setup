import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

export const timestamp = '1765123456.789012';
export const threadTimestamp = '1765123000.000100';
export const permalink = 'https://company.slack.com/archives/C123/p1765123456789012';
export const threadPermalink = `${permalink}?thread_ts=${threadTimestamp}&cid=C123`;
export const botSource = {
  id: 'assignment-v1',
  enabled: true,
  channel: 'C123',
  appId: 'A123',
  botId: 'B123',
  format: 'assignment-v1',
  assigneeMap: {'employee-42': 'U123'},
};

export function fixture(name) {
  return JSON.parse(fs.readFileSync(fileURLToPath(new URL(`./${name}.json`, import.meta.url)), 'utf8'));
}

export function reactionEnvelope() {
  return fixture('reaction-added');
}

export function botEnvelope() {
  return fixture('bot-assignment');
}

export function successfulReactionApi(calls, {text = 'Review the export request', url = permalink, ts = timestamp} = {}) {
  return async (method, params) => {
    calls.push({method, params});
    if (method === 'reactions.get') return {
      ok: true,
      type: 'message',
      channel: 'C123',
      message: {type: 'message', ts, text, ...(url === threadPermalink ? {thread_ts: threadTimestamp} : {})},
    };
    if (method === 'chat.getPermalink') return {ok: true, channel: 'C123', permalink: url};
    throw Error(`Unexpected Slack method ${method}`);
  };
}

export function successfulBotApi(calls, url = permalink) {
  return async (method, params) => {
    calls.push({method, params});
    if (method === 'chat.getPermalink') return {ok: true, channel: 'C123', permalink: url};
    throw Error(`Unexpected Slack method ${method}`);
  };
}
