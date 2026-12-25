# WRK Team для Orca

Плагин Orca, который собирает команду AI-ботов с ролями для выполнения крупных задач. Боты работают как реальная команда: перед тем как писать код, согласовывают scope, design и факты; каждый worker создаёт видимую ветку в Git.

| Профиль | Модели | Для кого |
|---------|--------|----------|
| [Home](profiles/home.json) | Codex (Astra, Sol, Terra) | Личные проекты, подписка Codex |
| [Work](profiles/work.json) | Pi + DeepSeek, Qwen, Kimi | Рабочие проекты через LiteLLM |

## Быстрый старт

1. **Установи плагин.** Orca → Settings → Plugins → Add plugin → From a Git URL… → `https://github.com/bakac0/agents-setup#main`
2. **Выбери профиль.** Открой правую панель **WRK Team**, выбери **Home** или **Work**.
3. **Создай ботов.** Нажми **Добавить** у нужных ролей. В Bots → New bot выбери клиент (Codex / Pi), скопируй имя, нажми Create. Вернись в панель, нажми **Применить роли**.
4. **Работай.** Открой чат TechLead и напиши задачу. TechLead сам решит кого подключить.

## Команда

Боты взаимодействуют в фиксированном порядке:

```
Ты → TechLead → Product (что?) → Architect (как?) → Research (факты?) → Workers (делают) → Reviewer (проверяет) → Ты
```

### Роли

| Роль | Отвечает за | Начинает работу |
|------|-------------|-----------------|
| **TechLead** | Владелец доставки. Декомпозирует, запускает workers, интегрирует, проверяет. | По задаче от пользователя |
| **Product** | Уточняет что строить: outcome, acceptance criteria, exclusions. | По запросу TechLead |
| **Architect** | Выбирает архитектуру: контракты, миграции, границы системы. | По запросу TechLead |
| **Research** | Проверяет факты: документация, версии, сравнения. | По запросу TechLead или Architect |
| **Reviewer** | Инспектирует финальный diff перед сдачей. | По запросу TechLead |
| **Ops** (только Work) | CI/CD, релизы, investigation. | По запросу |

### Пример

Задача: *"Добавить экспорт CSV с фильтрацией"*

1. → **TechLead**: даёте задачу
2. TechLead → **Product**: уточняет какие строки экспортировать, нужна ли шапка, как быть с пустым результатом
3. TechLead → **Architect**: спрашивать ли потоковую выгрузку или всё сразу
4. TechLead → **Workers × 2**: API (`bot/builder-medium/api`) + UI (`bot/builder-medium/ui`). Каждый в своей ветке.
5. TechLead → **Reviewer**: проверяет интеграцию
6. TechLead → **Вам**: результат

В Git видно: `git branch -r` покажет `bot/builder-medium/api`, `bot/builder-medium/ui`.

## Установка (подробно)

1. Открой **Settings → Plugins → Add plugin → From a Git URL…**. Вставь:
   ```
   https://github.com/bakac0/agents-setup#main
   ```
   Нажми **Continue**, проверь версию коммита, установи, включи. Разреши доступ `trusted-worker`.
2. Открой **WRK Team** в правой панели. Выбери **Home** или **Work**.

### Создание ботов

В **Bots → + → New bot** выбери этот компьютер и клиента (Codex для Home, Pi для Work). Скопируй имя роли из панели, оставь описание пустым, создай. В панели проверь отмеченных ботов и нажми **Применить роли**.

Можно начать с одной роли (TechLead). Он сможет запросить остальных через панель.

### Установка скриптом (без плагина)

Если плагин не нужен, роли можно поставить напрямую:

```bash
git clone https://github.com/bakac0/agents-setup && cd agents-setup
node install.mjs work            # или: node install.mjs home
node install.mjs work --dry-run  # показать изменения, ничего не писать
```

Скрипт находит ботов по имени в `~/.orca/bots/`, пишет им `SOUL.md` и скиллы, и переключает профиль **work** на установленный клиент OpenCode (`opencode2`). OpenCode не принимает `--model` при запуске, поэтому маршруты воркеров содержат только агента. Если бота нет, скрипт печатает готовую команду `orca bot create --offer …` — подтвердите карточку в чате. Старый `SOUL.md` сохраняется рядом как `.bak`.

### Skills и MCP

- **Скиллы → Установить выбранные** — добавляет общие инструкции в `~/.agents/skills`
- **MCP** — включи **Your MCP servers** в настройках каждого бота для доступа к ProjectMem и Context7
- Для ProjectMem установи [uv с uvx](https://docs.astral.sh/uv/getting-started/installation/)
- Для Context7 войди через OAuth в **Settings → MCP servers**

## Ежедневная работа

Пиши TechLead обычным языком. Он сам:
- Уточнит scope через Product если нужно
- Спросит архитектуру через Architect
- Разобьёт на workers
- Запросит ревью
- Вернёт результат

Вопросы требующие твоего решения — в **Activity → Needs you**. Статус задач — в панели **Задачи**.

### Команда → Дебаты с TechLead
Введи вопрос, TechLead опросит доступных Architect, Reviewer, Research и вернёт рекомендацию.

## Настройки и обновление

Локальные настройки: `~/.orca/agents-setup-orca/`. Создай `home.local.json` или `work.local.json` для переопределения моделей или чатов.

```json
{
  "profile": "work",
  "targets": {"demo": "orca_session_id:REPLACE"},
  "roles": {"builder-medium": {"agent": "pi", "model": "litellm/your-model"}}
}
```

После изменений нажми **Обновить** и **Применить роли**.

Для разработки: загрузи корень через **Settings → Plugins → ⋯ → Development folders…**. Проверки: `node --test` и `orca plugin check .`.