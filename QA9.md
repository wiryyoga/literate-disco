# Premier RC9 — протокол локальной приёмки

Не допуск на прод. Изолированные данные, Node.js 22. Сравнение: premier-site-2026-12-15.zip. В исходном архиве 505 файлов, пропусков нет. Прямое сравнение байтов, а не дат.

## Целевой прогон

419/419, 0 пропусков, 160,8 с, последовательный запуск. Включает контрольные точки, восстановление, действия, карточки, скачивание проекта и ZIP, реальную локальную компиляцию и скачивание PE, отбраковку ELF, модели состояний облака и лимиты Python. В CLD-10 тест теперь ждёт закрытия трёх терминалов имитатора перед очисткой каталога. Предыдущий прогон: ENOTEMPTY при очистке и SIGKILL тестового процесса. Ожидания по числу слотов не ослаблены.

В Chromium отдельно проверены меню Core и сохранение режимов on/off/auto после перезагрузки RU 1250px и EN 390px. Поиск и статус доступного облака заданы в тестовой странице; реальные провайдеры не проверялись. Английская серия повторена отдельно после остановки общего прогона по таймауту.

## Общая регрессия — не зелёная

Первичный обход 110 файлов против 103 исходных, по два процесса, до 45 с на файл. Позже tests/tool-limits.test.js проверен целевым прогоном. Проблемы api-stream и core-dialogs не повторились после последовательного прогона и исправления подсказки. В списке ниже остальные проблемные файлы: на исходной базе они тоже не прошли. Совпадение имён не доказывает одинаковую причину. Для stage2-chat — 12 одинаково названных отказов при более долгом прогоне. Для stage2-api — SIGKILL на обеих версиях, не считать проверенным. Для старых HTTP-тестов предпринят повтор с --test-force-exit. Недостаточно для вывода об отсутствии регрессий.

- `test/admin-model-ids.test.js` — не пройден
- `test/artifact-edit.test.js` — не пройден
- `test/artifact-server.test.js` — лимит времени первого прогона
- `test/assets.test.js` — лимит времени первого прогона
- `test/chat-server.test.js` — лимит времени первого прогона
- `test/chat-stream.test.js` — не пройден
- `test/cloud.test.js` — не пройден
- `test/game-check-server.test.js` — лимит времени первого прогона
- `test/growth.test.js` — не пройден
- `test/i18n.test.js` — не пройден
- `test/model-ids.test.js` — не пройден
- `test/notices.test.js` — не пройден
- `test/pay-assist.test.js` — не пройден
- `test/publication.test.js` — не пройден
- `test/server.test.js` — не пройден
- `tests/biz34-cost-check.test.js` — не пройден
- `tests/chat-reliability.test.js` — не пройден
- `tests/reset-and-trials.test.js` — не пройден
- `tests/stage1-payments.test.js` — не пройден
- `tests/stage2-api.test.js` — не пройден
- `tests/stage2-chat.test.js` — лимит времени первого прогона
- `tests/stage3-agent-server.test.js` — не пройден
- `tests/stage3-desktop-agent.test.js` — не пройден
- `tests/ultra-plan.test.js` — не пройден
- `tests/ultra.test.js` — не пройден

Повтор старых файлов: 1 — ошибка, 124 — таймаут.

```
1 premier artifact-server
1 premier assets
124 premier chat-server
1 premier game-check-server
1 premier-qa9 artifact-server
1 premier-qa9 assets
124 premier-qa9 chat-server
1 premier-qa9 game-check-server
```

Для приёмки: повторить на стенде с достаточной памятью, проверить бизнес-ожидания по действующим тарифам, расчёты при обрывах, реальный Docker и запуск Windows. Не заменять биллинг старыми версиями.

## Изменены

- agent.js
- cloud.js
- code.js
- command-history.js
- public/agent.js
- public/chat.html
- public/cloud.js
- public/core/core-tasks.css
- public/en/agent.js
- public/en/chat.html
- public/en/cloud.js
- public/en/js/04-render.js
- public/en/js/05-chat.js
- public/en/js/09-events.js
- public/js/04-render.js
- public/js/05-chat.js
- public/js/09-events.js
- public/js/task-card.js
- sandbox/cloud.Dockerfile
- server.js
- task-continue.js
- task-files.js
- task-operation.js
- tests/core-tools.test.js
- tests/stage3-cloud-limits.test.js
- tests/stage3-util.js

## Добавлены

- QA9.md
- README.md
- public/js/tool-modes.js
- sandbox/check-build.sh
- sandbox/windows-x64.cmake
- scripts/audit-env.sh
- search-intent.js
- tests/build6.test.js
- tests/cloud-resources.test.js
- tests/manual-modes.test.js
- tests/search-intent.test.js
- tests/task-work.test.js
- tests/tool-health.test.js
- tests/tool-limits.test.js
- tests/tool-modes.test.js
- tool-health.js
- tool-modes.js
- windows-format.js
