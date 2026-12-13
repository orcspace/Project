# Mini

Изолированные Linux-компьютеры для ИИ-агентов. Ставишь одно приложение на Mac или Windows, создаёшь контейнер с 3 или 5 ГБ памяти и получаешь для агента отдельный компьютер: терминал, файлы и браузер Chromium. Ты видишь его экран, можешь взять управление, откатить любой шаг агента или сбросить всё.

![Mini, тёмная тема](docs/screenshots/app-dark.png)

## Что в репозитории

| Папка | Что это | Состояние |
|---|---|---|
| `proto/` | Протокол v1: `PROTOCOL.md`, `methods.json` (87 команд), типы, Node-клиент, мок-движок | готово |
| `app/` | Приложение на Electron + React + TypeScript, без localhost | готово, работает на мок-движке |
| `app/src/sdk/` | `<mini-screen>`: экран контейнера с управлением для любого другого приложения или сайта | готово |
| `cli/` | Команда `mini`: все 87 команд протокола | готово |
| `mcp/` | MCP-сервер `mini-mcp`: 74 инструмента для агентов | готово |
| `scripts/` | Установка из исходников на Mac (Apple Silicon) и Windows 11 | готово |
| движок `minid` и мини-Linux | Rust-движок внутри VM (Virtualization.framework / WSL2) | делается отдельно |

Пока настоящего движка нет, приложение само запускает мок-движок: всё в интерфейсе работает, но браузер и терминал ненастоящие.

## Установка

### Mac на Apple Silicon (M1–M4)

Нужно: macOS 13 или новее, Node.js 20+ (`brew install node`).

```bash
git clone https://github.com/orcspace/project.git mini && cd mini
git checkout mini/app-cli-mcp
bash scripts/setup-mac.sh          # собрать и запустить
bash scripts/setup-mac.sh --dmg    # собрать Mini.dmg в app/release/
```

Сборка не подписана: при первом запуске нажми на Mini правой кнопкой и выбери «Открыть». В `.dmg` уже есть разрешение `com.apple.security.virtualization`, оно нужно для мини-Linux (`app/build/entitlements.mac.plist`).

### Windows 11 (x64)

Нужно: Windows 11, Node.js 20+ (`winget install OpenJS.NodeJS.LTS`).

```powershell
git clone https://github.com/orcspace/project.git mini; cd mini
git checkout mini/app-cli-mcp
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1              # собрать и запустить
powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1 -Installer   # собрать установщик .exe в app\release\
```

Скрипт проверит WSL2 и, если он выключен, спросит, включить ли его (нужны права администратора и, возможно, перезагрузка). Установщик делает то же при установке. Сборка не подписана, поэтому SmartScreen может предупредить: «Подробнее» → «Выполнить в любом случае».

## Подключить агента

В приложении нажми «Подключить агента»: получишь ключ, конфиг MCP, команду для Claude Code и готовый промпт. То же из терминала:

```bash
mini connect "Claude Code"
```

```json
{ "mcpServers": { "mini": { "command": "/Applications/Mini.app/Contents/MacOS/Mini", "args": [".../mcp/mini-mcp.mjs"], "env": { "ELECTRON_RUN_AS_NODE": "1", "MINI_KEY": "mk_..." } } } }
```

Агент видит инструменты `mini_container_new`, `mini_exec_run`, `mini_fs_write`, `mini_browser_search`, `mini_browser_click`, `mini_screen_frame`, `mini_screen_input`, `mini_steps_rewind`, `mini_preview_start` и ещё 65.

## Команды

```bash
mini ls                                  # контейнеры
mini new research --ram_gb 5             # новый контейнер
mini run research "python3 -V"           # команда в терминале
mini open research https://example.com   # открыть сайт
mini search research "лучший async runtime для rust"
mini read research                       # страница текстом со ссылками [1], [2]…
mini click research ref:2
mini signin research google              # вход в Google делаешь ты на экране, сессия остаётся в профиле
mini screen research                     # снимок экрана
mini steps research                      # шаги агента
mini rewind research 3                   # откат к шагу 3
mini shell research                      # интерактивный терминал
mini help                                # все 87 команд
```

## Экран в других приложениях

Любое приложение с ключом (права `screen.view` и `screen.control`) может показывать экран контейнера и управлять им: `screen.subscribe` шлёт кадры, `screen.input` принимает мышь и клавиатуру, `screen.takeover` и `screen.release` передают управление. Готовый виджет:

```ts
import { defineMiniScreen } from "./app/src/sdk/mini-screen";
defineMiniScreen();
const el = document.createElement("mini-screen");
await el.attach(transport, "research", { fps: 12 });   // transport: call() + onEvent()
await el.setControl(true);                              // взять управление
```

## Интерфейс

Тёмная и светлая темы, четыре палитры, свой акцентный цвет, размер шрифта, скругления и плотность. Панели можно прятать и менять местами, все горячие клавиши переназначаются, есть поле для своего CSS. Палитра команд (`Ctrl+K` / `⌘K`) запускает любое действие и любую команду протокола с формой параметров.

![Mini, светлая тема](docs/screenshots/app-light.png)

## Разработка

```bash
npm install
npm run build          # proto → cli → mcp → app
npm run mock           # мок-движок отдельно (сокет ~/.mini/mini.sock или $MINI_SOCKET)
npm start              # приложение
npm run typecheck
```

Связь без localhost: приложение → Unix-сокет (`~/Library/Application Support/Mini/mini.sock`) или named pipe (`\\.\pipe\mini-<user>`) → vsock → `minid`. Подробно в [`proto/PROTOCOL.md`](proto/PROTOCOL.md).
