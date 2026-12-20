# Команда Orca

[Дом](profiles/home.json) — Codex по подписке. [Работа](profiles/work.json) — Pi через LiteLLM. Основные задачи выполняет DeepSeek, сложные изменения — Qwen, ревью — Kimi. Нужны Git, Node.js 22.20+, [uv с uvx](https://docs.astral.sh/uv/getting-started/installation/), клиент с поддержкой MCP и запущенная Orca с включённым CLI.

## Запуск

1. Выбери один профиль на этой машине. В командах ниже замени `home` на `work` для работы. Проверь доступные модели в клиенте. Для Pi заранее настрой провайдер `litellm` в [models.json](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md) со своим адресом и `"apiKey": "$LITELLM_API_KEY"`.
2. Из корня репозитория запусти `node setup.mjs home`. Предпросмотр покажет общие инструменты, модели, личные скиллы и текст для чата. Он ничего не меняет.
3. В [Orca](https://orca.dev/docs/bots) создай локального `TechLead` через **Bots → + → New bot → Start from scratch**. Оставь описание пустым, выбери клиента и модель из предпросмотра. Отправь последние две строки вывода в личный чат TechLead. Он вызовет `--offer` для недостающих ботов. Нажми **Create bot** на нужных карточках. Для работы только с TechLead пропусти предложения.
4. После первого ответа ботов выполни в обычном терминале `node setup.mjs home --apply`. Команда настроит общие инструменты выбранного клиента, назначит модели и установит `SOUL.md` и личные скиллы каждому существующему боту профиля. Открой новые чаты. В **Settings → Orchestration** выбери **Nested worker depth = 1**. Встроенные сабагенты клиента ограничиваются отдельно.

### Если Windows сообщает `spawnSync orca.exe ENOENT`

Открой [Settings → General → Command line](https://orca.dev/docs/cli/overview) в Orca, включи **orca in other terminals**, подтверди **Register** и открой новый PowerShell. Проверь `orca status --json`. Встроенный терминал может потребовать перезапуска самого редактора.

Для стандартной установки скрипт ищет CLI в `PATH`, затем в `%LOCALAPPDATA%\Programs\Orca` и `%ProgramFiles%\Orca`. Для своего пути укажи полный путь к CLI в текущем PowerShell. Замени `D:\Apps\Orca` на каталог приложения.

```powershell
$env:ORCA_CLI_COMMAND = 'D:\Apps\Orca\resources\bin\orca.exe'
& $env:ORCA_CLI_COMMAND status --json
```

После успешной проверки повтори `node setup.mjs home --apply` в этом окне. Если нужно сбросить свой путь, выполни `Remove-Item Env:ORCA_CLI_COMMAND`.

## Общие инструменты

При обычном `--apply` установщик регистрирует два MCP в пользовательских настройках выбранного клиента. У Codex это `~/.codex/config.toml`, у Pi — `~/.pi/agent/mcp.json`. Один общий скилл виден обоим клиентам на этой машине. Существующие регистрации, включая отключённые, и локальные копии скилла сохраняются.

| Инструмент | Что получает агент |
| --- | --- |
| [ProjectMem](https://github.com/riponcm/projectmem) | Сервер `uvx --from projectmem==0.3.7 pjm-mcp` для чтения решений, неудачных попыток и проверенных исправлений. |
| [Context7](https://context7.com/docs/howto/oauth) | Документация библиотек через OAuth. Если потребуется вход, выполни `codex mcp login context7` или `pi mcp login context7`. |
| [Structural Search](skills/structural-search/SKILL.md) | `~/.agents/skills/structural-search/SKILL.md`. Для поиска используй [ast-grep](https://ast-grep.github.io/guide/quick-start.html) или команду через `npx` из скилла. |

Для настройки без Orca выполни `node setup.mjs home --globals --apply`. Флаг `--bots` ограничивает изменения ботами. Для отдельных инструментов выбери `--projectmem`, `--context7`, `--skill` или `--serena`. Последний регистрирует уже установленную Serena. Без `--apply` доступен предпросмотр.

Открой новый чат бота и проверь `/mcp`. [Список серверов хоста Orca](https://orca.dev/docs/agents/mcp-servers) управляется отдельно. Установщик не включает `Tools → Your MCP servers` и не дублирует там настройки клиентов. Для отдельного аккаунта или другого клиента проверь его собственную конфигурацию.

### Память конкретного проекта

Установка не создаёт `.projectmem/`. При настройке нового проекта TechLead может инициализировать память с разрешения владельца. Для ручной инициализации один раз выполни в основном checkout целевого проекта следующую команду.

```sh
uvx --from projectmem==0.3.7 pjm init --no-hooks --no-global --no-watch --no-backfill --no-claude-md --no-mcp-config --no-structure
```

Команда регистрирует проект, создаёт файлы памяти и может изменить `.gitignore`. Проверь изменения перед коммитом. Для `agents-setup`, домашних папок ботов и временных worktree пропусти этот шаг. Владелец карточки сверяет путь через `current_project`, передаёт исполнителям нужные решения и записывает проверенный итог.

## Ежедневная работа

Начни с TechLead или напиши профильному боту напрямую. Опиши результат своими словами. Бот сам выбирает нужный скилл из своей папки `skills/`. Временный исполнитель получает конкретное задание от владельца карточки. Только владелец отправляет тебе вопросы в [Activity → Needs you](https://orca.dev/docs/activity). Включи **Settings → Experimental → Activity Center**, чтобы видеть их вместе.

| Бот | Пример запроса | Личные скиллы |
| --- | --- | --- |
| [TechLead](bots/TechLead) | Добавь экспорт CSV. Раздели API и интерфейс, собери результат и запроси ревью. | `onboard`, `decompose`, `swarm`, `chase`, `digest`, `correct`, `reflect` |
| [Product](bots/Product) | Уточни, какие строки экспортировать, предложи критерии и разбей на задачи. | `grill-me`, `write-a-prd`, `prd-to-issues` |
| [Architect](bots/Architect) | Сравни потоковую выгрузку и фоновую задачу, зафиксируй решение. | `architecture-review`, `write-adr`, `blast-radius` |
| [Research](bots/Research) | Проверь поддержку CSV в двух библиотеках по первичным источникам. | `deep-research` |
| [Reviewer](bots/Reviewer) | Проверь итоговый diff, права доступа и обработку пустой выборки. | `review-diff`, `code-review`, `blast-radius`, `interrogate`, `verify-this` |
| [Ops](bots/Ops) · только work | Найди причину падения пайплайна и подготовь сводку по релизу. | `ci-investigation`, `release-management` |

Для простой правки TechLead выбирает одного исполнителя. Для независимых частей [Swarm](bots/TechLead/skills/swarm/SKILL.md) запускает до трёх сессий на одной карточке, из них до двух авторов в отдельных worktree. Сравнение двух вариантов по общим критериям запускается по запросу. Скрипт и модели Swarm устанавливаются в папку TechLead.

### Проверка результата

- **Architect и Reviewer** используют [blast-radius](bots/shared/skills/blast-radius/SKILL.md) для проверки последствий. Например, сможет ли старый импортёр прочитать новый CSV, если поле с нулём исчезнет.
- **Reviewer** проверяет утверждения через [verify-this](bots/Reviewer/skills/verify-this/SKILL.md). Для вопроса «Время выгрузки сократилось на 20%?» он сравнит замеры на одинаковых данных. Без исходного замера ответ останется неопределённым.
- **Reviewer** ищет воспроизводимые контрпримеры через [interrogate](bots/Reviewer/skills/interrogate/SKILL.md). Для проверки двумя моделями попроси об этом прямо. Ещё одно основание — существенное разногласие после проверки. Владелец карточки может добавить одного исполнителя `reviewer-independent` в режиме чтения. По умолчанию дома это Astra в дополнение к Sol, на работе — Qwen в дополнение к Kimi. Если идентификаторы моделей совпадают, установщик скрывает этот вариант.
- **TechLead** по просьбе или при двух независимых случаях одной ошибки применяет [correct](bots/TechLead/skills/correct/SKILL.md) и предлагает способ её предотвратить. [Reflect](bots/TechLead/skills/reflect/SKILL.md) помогает извлечь урок из сложной задачи. Изменения скиллов требуют отдельного согласования.

Установка не создаёт расписаний и не выдаёт доступ к поиску, CI или трекерам. Для сводки напиши TechLead «Что ждёт моего ответа и что готово к ревью?».

## Обновление

После обновления ветки или профиля повтори `node setup.mjs home --apply` и открой новые чаты. Если нужны только обновления ботов, выполни `node setup.mjs home --bots --apply` или `node setup.mjs work --bots --apply`. Скрипт сверяет ID, имя и клиент, проверяет конфликты до смены моделей и сохраняет копии заменяемых файлов в `~/.orca/agents-setup-orca/`. Остальные скиллы и память ботов сохраняются.

При конфликте со скиллом сравни файлы и перенеси свою версию в отдельную папку перед повтором. Для замены отредактированного `SOUL.md` после проверки выполни `node setup.mjs home --adopt TechLead --apply`. Команда обновит только выбранного бота. Защита скиллов от перезаписи остаётся в силе. При ошибке уже применённые настройки остаются. Модели можно вернуть через Orca.

Для локальной привязки чата создай `profiles/work.local.json` с `{"profile":"work","targets":{"demo":"orca_session_id:REPLACE"}}`. Замени адрес на настоящий. Так же можно переопределять отдельные записи `bots` и `roles`, задавая клиент и модель целиком. Эти файлы игнорируются Git. Проверки репозитория запускаются командой `node --test`.
