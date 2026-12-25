# Walkthrough: добавить экспорт CSV

Полный сценарий работы команды. Каждый шаг показывает кто с кем говорит, что происходит в Orca, что видно в Git.

## Предусловия

- Проект инициализирован в Orca (repo list показывает `id:<repo>`)
- TechLead создан и имеет роль в WRK Team
- Product, Architect, Research, Reviewer созданы (можно не все, TechLead отметит gaps)
- Включен **Your MCP servers** для каждого бота

## Шаг 1. Пользователь → TechLead

Открой чат TechLead и напиши:

> Добавь экспорт CSV на странице со списком заказов. Пользователь выбирает фильтры и нажимает "Экспорт". Должен скачаться CSV-файл с отфильтрованными данными.

**Что делает TechLead:**
1. Создаёт Item: `orca bot item add --title "Orders · CSV export" --done-means "CSV with filtered orders downloads and opens correctly"`
2. Проверяет, что scope достаточно чёткий. Если нет — переходит к шагу 2.

## Шаг 2. TechLead → Product

TechLead видит неопределённость: *какие строки экспортировать? что в шапке? пустой результат?*

```
orca orchestration send --to bot:Product --chat new --type question \
  --subject "Orders · CSV export scope" \
  --body-file /tmp/csv-scope-brief.md
```

**Brief (`csv-scope-brief.md`):**
```markdown
Item: 17
We need to export filtered orders as CSV. Open questions:
1. What columns go in the header?
2. What if the filter returns 0 rows — empty file with header, or no file?
3. Is the full data set needed or a predefined subset (id, date, amount, status)?
```

**Product отвечает:** указывает точные колонки, 0 строк = пустой файл только с заголовком, полный набор данных.

TechLead записывает ответ на Item и обновляет acceptance criteria.

## Шаг 3. TechLead → Architect

TechLead спрашивает архитектуру: *выгружать всё сразу или передавать потоком?*

```
orca orchestration send --to bot:Architect --chat new --type question \
  --subject "Orders · CSV export design" \
  --body-file /tmp/csv-arch-brief.md
```

**Architect проверяет:**
- Есть ли ограничение по памяти на текущем API
- Сколько максимально строк может быть (если 50 000+, нужен streaming)
- Какой формат errors — пропустить строку или весь файл?

**Architect отвечает:** Для первых N тысяч — обычная выгрузка в память, хватит. Если строк > 5000 — streaming response. Добавить флаг `Accept: text/csv`. Rollback: убрать роут, старый JSON остаётся.

## Шаг 4. TechLead проверяет факты через Research

Ничего нового — архитектура прямолинейная. Research не нужен. TechLead делает пометку: *"Fact check skipped — design uses known libraries and patterns"*.

## Шаг 5. TechLead запускает workers

TechLead решает разделить на 2 независимых workers:

1. **API** — endpoint с CSV streaming (`bot/builder-medium/csv-api`)
2. **UI** — кнопка "Экспорт" и обработка скачивания (`bot/builder-medium/csv-ui`)

Использует swarm:

```json
{
  "item": 17,
  "repo": "id:orders-app",
  "base": "a1b2c3d4e5f6...",
  "mode": "split",
  "goal": "CSV export with filtered orders",
  "checks": "Header matches spec, 0-row case returns header-only CSV, 5000+ rows stream",
  "lanes": [
    {
      "name": "csv-api",
      "role": "builder-medium",
      "task": "Implement GET /orders/export with Accept: text/csv, streaming for >5000 rows",
      "paths": ["server/routes/export"]
    },
    {
      "name": "csv-ui",
      "role": "builder-medium",
      "task": "Add Export button to orders page, download handler, loading state",
      "paths": ["web/orders/export"]
    }
  ]
}
```

**Что происходит в Orca:**
- Два workers стартуют параллельно
- Каждый получает свой worktree с веткой:
  - Worker 1: `bot/builder-medium/csv-api`
  - Worker 2: `bot/builder-medium/csv-ui`
- Каждый коммитит и пушит изменения по ходу работы

**В Git видно:**
```
$ git branch -r
origin/bot/builder-medium/csv-api
origin/bot/builder-medium/csv-ui
origin/main
```

## Шаг 6. Интеграция

Когда оба workers завершились:
1. TechLead проверяет результаты через `skills/chase/SKILL.md`
2. Мерджит обе ветки в основную (или проверяет что они совместимы)
3. Запускает тесты интеграции
4. Фиксирует результат на Item

## Шаг 7. TechLead → Reviewer

TechLead отправляет финальный diff на ревью:

```
orca orchestration send --to bot:Reviewer --chat new --type question \
  --subject "Orders · CSV export review" \
  --body-file /tmp/csv-review-brief.md
```

**Brief:**
```markdown
Item: 17
Repo: id:orders-app
Base: main (SHA)
Head: integrated with bot/builder-medium/csv-api + csv-ui
Changes:
- server/routes/export/csv.js (new)
- web/orders/export/button.jsx (new)  
- web/orders/export/handler.js (new)
Acceptance cases:
1. GET /orders/export?status=shipped returns CSV with matching orders
2. Header row: id, date, amount, status
3. Empty filter → header-only CSV, not an error
4. >5000 rows → streaming (check chunked transfer)
Tests: npm test passes
```

**Reviewer проверяет:**
- Обработка пустого результата
- Правильное экранирование CSV (кавычки, запятые в полях)
- Streaming действительно работает (Content-Type, Transfer-Encoding)
- Кнопка UI показывает loading и disabled во время загрузки

**Reviewer отвечает:** PASS или ISSUES с конкретными строками.

## Шаг 8. TechLead → Пользователь

Если ISSUES — TechLead чинит и возвращается к шагу 7. Если PASS — закрывает Item:

```
orca bot item set 17 --status done --close-note "CSV export live. GET /orders/export with Accept: text/csv. Reviewed by Product and Reviewer."
```

Сообщает пользователю:
> ✅ Экспорт CSV готов. API на `/orders/export` с `Accept: text/csv`. UI — кнопка "Экспорт" на странице заказов. Протестировано: пустой результат, >5000 записей (stream), экранирование. Ветки `bot/builder-medium/csv-api` и `bot/builder-medium/csv-ui` видны в Git.

## Итог

| Что | Результат |
|-----|-----------|
| Ветки в Git | `bot/builder-medium/csv-api`, `bot/builder-medium/csv-ui` |
| Item в Orca | #17 — closed |
| Сколько раз обращались к вам | 0 (все решения внутри команды) |
| Ручных действий | 1 — дать задачу |

## Варианты

### Если Product недоступен
TechLead документирует gap на Item: *"Product not available — assumed header columns from existing order table + id, date, amount, status"*. Принимает решение сам.

### Если Architect недоступен
TechLead документирует gap. Использует самое простое решение (выгрузка в память). Добавляет note: *"Revisit streaming when >5000 rows confirmed"*.

### Если только один worker (простое изменение)
Вместо swarm — один `worker-start`:
```
orca orchestration worker-start --environment local --item 17 \
  --repo id:orders-app --worktree new-child --branch bot/builder-simple/csv \
  --base-branch main --agent pi --model litellm/deepseek-v4.1-flash \
  --spec-file /tmp/csv-brief.md
```

### Race (сравнение двух подходов)
Если нужно сравнить два решения (например, streaming vs buffered), используй `mode: "race"` в swarm. TechLead запускает два builder-а с одинаковой задачей и проверяет результат по rubric.