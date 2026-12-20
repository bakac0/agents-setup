const text = value => typeof value === 'string' ? value.trim() : '';

// Orca 1.4.316 has no Review or Blocked Item status. Only use explicit signals
// from its cached, visible, open PRs. Keep the original status on every row.
function classify(item, links, now) {
  const {status} = item;
  if (status === 'done') {
    const worker = links.findLast(link => link?.kind === 'dispatch' && text(link.report?.subject));
    return ['completed', text(item.closeNote) || (worker ? 'Отчёт исполнителя · ' + text(worker.report.subject) : '')];
  }
  if (status === 'canceled') return ['other', 'Отменено'];
  if (item.snoozedUntil > now) return ['other', 'Отложено'];
  // The host serializes all decision prompts, options and recommendations in text.
  if (status === 'needs_you') return ['needs-you', text(item.question?.text) || text(item.question?.gist)];
  if (status === 'planned') return ['other', 'Запланировано'];
  if (status !== 'in_progress' && status !== 'waiting') return ['other', status];

  const prs = links.map(link => link?.pr).filter(pr =>
    pr?.shown === true && pr.state === 'open' && Number.isSafeInteger(pr.number));
  const wait = status === 'waiting' ? text(item.wait?.text) : '';
  const evidence = (pr, reason) => ['PR #' + pr.number + ' · ' + reason + ' (кеш Orca)', wait].filter(Boolean).join('\n');
  const blocked = prs.find(pr => pr.checks === 'failure' || pr.review === 'CHANGES_REQUESTED');
  if (blocked) {
    const reason = blocked.checks === 'failure' ? 'не прошли проверки' : 'запрошены изменения';
    return ['blocked', evidence(blocked, reason)];
  }
  const review = prs.find(pr => pr.review === 'REVIEW_REQUIRED');
  if (review) return ['review', evidence(review, 'требуется ревью')];
  if (status === 'waiting') return ['waiting', wait];
  return ['running', ''];
}

function row(item, bot, now) {
  const links = Array.isArray(item.links) ? item.links : [];
  const workers = new Map();
  for (const link of links) {
    if (link?.kind !== 'dispatch') continue;
    // A follow-up and its predecessor both report the latest dispatch.
    const id = text(link.latest) || text(link.ref);
    if (id) workers.set(id, {id, title: text(link.title), agent: text(link.agent), state: text(link.state)});
  }
  const [status, detail] = classify(item, links, now);
  return {
    id: item.number, title: text(item.title), owner: text(item.owner?.name) || text(bot.name) || bot.id,
    status, rawStatus: item.status, detail, workers: [...workers.values()],
    lastActivityAt: Number.isFinite(item.lastActivityAt) ? item.lastActivityAt : null,
  };
}

export async function activity(call, signal) {
  signal?.throwIfAborted();
  const roster = await call(['bot', 'list'], signal);
  if (!Array.isArray(roster?.bots)) throw Error('Orca не вернула список ботов.');
  const bots = roster.bots.filter(bot => !bot?.server);
  const rows = new Map(), warnings = new Set(), now = Date.now();

  async function read(bot) {
    try {
      if (!text(bot?.id) || /^[-\s]/.test(bot.id)) throw Error();
      // Closed history can crowd an older open question out of the newest page.
      for (const flags of [['--all'], []]) {
        signal?.throwIfAborted();
        const page = await call(['bot', 'item', 'list', '--bot', bot.id, ...flags, '--limit', '100'], signal);
        if (!Array.isArray(page?.items) || (page.botId && page.botId !== bot.id)) throw Error();
        for (const item of page.items) {
          if (!Number.isSafeInteger(item?.number) || item.number <= 0 || !text(item.title) || !text(item.status) ||
              (item.owner?.botId && item.owner.botId !== bot.id)) {
            warnings.add('Orca вернула неполные карточки.');
            continue;
          }
          const previous = rows.get(item.number);
          if (!previous || item.lastActivityAt >= previous.lastActivityAt) rows.set(item.number, row(item, bot, now));
        }
        if (!page.nextCursor) break;
        warnings.add('Показаны только последние 100 карточек и до 100 открытых на бота.');
      }
    } catch {
      signal?.throwIfAborted();
      warnings.add('Не удалось прочитать задачи ' + (text(bot?.name) || 'бота') + '.');
    }
  }

  // Bound the number of local CLI processes even on larger rosters.
  for (let i = 0; i < bots.length; i += 3) await Promise.all(bots.slice(i, i + 3).map(read));
  signal?.throwIfAborted();
  const items = [...rows.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt || b.id - a.id);
  // Fit under Orca's 1 MiB and 10,000 object limits. Keep questions ahead of history.
  let bytes = 0, objects = 0;
  const visible = new Set();
  for (const needsOwner of [true, false]) {
    for (const item of items) {
      if ((item.status === 'needs-you') !== needsOwner) continue;
      const size = Buffer.byteLength(JSON.stringify(item));
      if (bytes + size <= 900_000 && objects + item.workers.length + 2 <= 9_900) {
        visible.add(item);
        bytes += size;
        objects += item.workers.length + 2;
      }
    }
  }
  if (visible.size < items.length) warnings.add('Часть карточек не поместилась в панель. Открой Items в Orca.');
  return {items: items.filter(item => visible.has(item)), warning: [...warnings].join(' ') || null};
}
