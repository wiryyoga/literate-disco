const ru = {
  files: 'Файлы', search: 'Поиск', preview: 'Превью', ai: 'ИИ', terminal: 'Терминал', chat: 'В чат', code: 'Код',
  newFile: 'Новый файл', newFolder: 'Новая папка', upload: 'Загрузить файлы', hidden: 'Скрытые файлы', more: 'Ещё', close: 'Закрыть', cancel: 'Отмена',
  rename: 'Переименовать', remove: 'Удалить', download: 'Скачать', downloadZip: 'Скачать архивом', searchHere: 'Искать в этой папке', copyPath: 'Скопировать путь',
  create: 'Создать', fileName: 'Имя файла', folderName: 'Имя папки', newName: 'Новое имя', badName: 'В имени не может быть «/», «.» и «..»',
  inFolder: 'в папке {p}', home: 'Домашняя папка', emptyTree: 'Здесь пока пусто. Создайте файл или загрузите проект.',
  removeAsk: 'Удалить «{p}»? Файл попадёт в корзину, восстановить его можно 7 дней.', cutList: 'Показаны первые 20 000 файлов',
  uploading: 'Загружаю: {n}', uploaded: 'Загружено: {n}',
  saved: 'Сохранено', saving: 'Сохраняю…', unsaved: 'Не сохранено', offline: 'Нет связи с сервером, пробую сохранить снова', readOnly: 'Только чтение',
  conflict: 'Файл «{p}» изменился на диске, пока вы его правили.', gone: 'Файл «{p}» удалён с диска, а у вас есть несохранённые правки.',
  keepMine: 'Оставить мою версию', takeDisk: 'Взять с диска', recreate: 'Создать заново', closeTab: 'Закрыть без сохранения', leaveAsk: 'Правки в «{p}» не сохранены. Закрыть вкладку и потерять их?',
  tooBig: 'Файл больше 8 МБ. Редактор такие не открывает, но его можно скачать.', binary: 'Это не текст в UTF-8, поэтому редактор его не открывает: сохранение испортило бы файл.',
  welcome: 'Выберите файл слева', quickHint: 'Быстро открыть файл', saveHint: 'Сохранить сейчас', findHint: 'Поиск по всем файлам', termHint: 'Терминал',
  quick: 'Перейти к файлу', quickNone: 'Ничего не найдено', loading: 'Загружаю…', line: 'Стр. {l}, столб. {c}',
  searchFor: 'Найти во всех файлах', matchCase: 'Учитывать регистр', wholeWord: 'Слово целиком', regex: 'Регулярное выражение',
  found: 'Совпадений: {n}, файлов: {f}', foundCut: 'Показаны первые {n} совпадений, уточните запрос', nothing: 'Ничего не найдено', scope: 'Папка: {p}', scopeOff: 'Искать везде',
  termNew: 'Новый терминал', termClosed: 'терминал закрыт, нажмите Enter, чтобы открыть снова', termTab: 'Терминал {n}', termMax: 'Можно открыть не больше трёх терминалов', openLink: 'Открыть ссылку {u}? Ссылки из вывода команд могут быть небезопасны.', open: 'Открыть',
  run: 'Запустить', reload: 'Обновить', newTab: 'Открыть в новой вкладке', auto: 'Обновлять при сохранении', page: 'Страница', port: 'Порт {p}', refreshPorts: 'Найти запущенные серверы',
  pageHint: 'Откройте HTML-файл, и он появится здесь. Страница обновляется, пока вы печатаете.', starting: 'Запускаю сервер, это может занять минуту…', startFailed: 'Сервер так и не ответил. Посмотрите вывод в терминале.',
  noPreview: 'Для сайтов с сервером администратору нужно указать адрес превью (CLOUD_PREVIEW_URL). Обычные HTML-страницы видны и без него.', noProject: 'Откройте файл проекта: рядом с ним или выше должен быть package.json или index.html.',
  model: 'Модель', askAi: 'Спросите об открытом файле', send: 'Отправить', stop: 'Остановить', insert: 'Вставить в файл', copy: 'Скопировать', copied: 'Скопировано', newChat: 'Новый разговор', withFile: 'Приложить открытый файл',
  aiHint: 'Модель видит открытый файл и выделенный фрагмент. Сама она файлы не меняет: код из ответа вставляете вы.', noModels: 'На сайте пока нет ни одной модели.', aiCut: 'Файл большой, модель увидит его начало.', aiEmpty: 'Модель вернула пустой ответ.', aiDropped: 'Соединение оборвалось.', inserted: 'Вставлено в {p}', noFile: 'Сначала откройте файл', planOnly: 'не в вашем тарифе',
  noPlan: 'Редактирование и терминал входят в платные тарифы. Сейчас файлы можно смотреть и скачивать.', noCloud: 'Облачный компьютер сейчас недоступен: файлы открываются, терминал не работает.', noHelper: 'IDE ещё не настроена на сервере. Администратору: запустите ide/build-helper.sh и перезапустите сайт.',
  'e.network': 'Нет связи с сервером', 'e.helper': 'Сервер файлов не отвечает, пробую ещё раз', 'e.missing': 'Файл или папка не найдены', 'e.exists': 'Такое имя уже занято', 'e.quota': 'Место в облачном компьютере закончилось. Удалите лишние файлы.', 'e.disk': 'На сервере заканчивается место', 'e.denied': 'Нет прав на этот файл', 'e.path': 'Так назвать или переместить нельзя', 'e.outside': 'Ссылка ведёт за пределы домашней папки', 'e.notfile': 'Это не обычный файл', 'e.big': 'Файл слишком большой', 'e.plan': 'Это входит в платные тарифы', 'e.readonly': 'Это входит в платные тарифы', 'e.off': 'Облачный компьютер выключен администратором', 'e.query': 'Ошибка в регулярном выражении', 'e.busy': 'Сервер занят, попробуйте ещё раз', 'e.other': 'Ошибка сервера ({s})',
};
const en: Record<Key, string> = {
  files: 'Files', search: 'Search', preview: 'Preview', ai: 'AI', terminal: 'Terminal', chat: 'To chat', code: 'Code',
  newFile: 'New file', newFolder: 'New folder', upload: 'Upload files', hidden: 'Hidden files', more: 'More', close: 'Close', cancel: 'Cancel',
  rename: 'Rename', remove: 'Delete', download: 'Download', downloadZip: 'Download as ZIP', searchHere: 'Search in this folder', copyPath: 'Copy path',
  create: 'Create', fileName: 'File name', folderName: 'Folder name', newName: 'New name', badName: 'A name can’t contain “/” or be “.” or “..”',
  inFolder: 'in {p}', home: 'Home folder', emptyTree: 'Nothing here yet. Create a file or upload a project.',
  removeAsk: 'Delete “{p}”? It goes to the trash and can be restored for 7 days.', cutList: 'Showing the first 20,000 files',
  uploading: 'Uploading: {n}', uploaded: 'Uploaded: {n}',
  saved: 'Saved', saving: 'Saving…', unsaved: 'Not saved', offline: 'No connection to the server, trying to save again', readOnly: 'Read only',
  conflict: '“{p}” changed on disk while you were editing it.', gone: '“{p}” was deleted from disk and you have unsaved changes.',
  keepMine: 'Keep my version', takeDisk: 'Use the disk version', recreate: 'Create it again', closeTab: 'Close without saving', leaveAsk: 'Changes in “{p}” aren’t saved. Close the tab and lose them?',
  tooBig: 'This file is over 8 MB. The editor can’t open it, but you can download it.', binary: 'This isn’t UTF-8 text, so the editor won’t open it: saving would damage the file.',
  welcome: 'Pick a file on the left', quickHint: 'Go to a file', saveHint: 'Save now', findHint: 'Search all files', termHint: 'Terminal',
  quick: 'Go to file', quickNone: 'Nothing found', loading: 'Loading…', line: 'Ln {l}, Col {c}',
  searchFor: 'Search all files', matchCase: 'Match case', wholeWord: 'Whole word', regex: 'Regular expression',
  found: 'Matches: {n}, files: {f}', foundCut: 'Showing the first {n} matches, narrow the search', nothing: 'Nothing found', scope: 'Folder: {p}', scopeOff: 'Search everywhere',
  termNew: 'New terminal', termClosed: 'terminal closed, press Enter to open it again', termTab: 'Terminal {n}', termMax: 'You can open up to three terminals', openLink: 'Open {u}? Links printed by commands may be unsafe.', open: 'Open',
  run: 'Run', reload: 'Reload', newTab: 'Open in a new tab', auto: 'Reload on save', page: 'Page', port: 'Port {p}', refreshPorts: 'Find running servers',
  pageHint: 'Open an HTML file to see it here. The page updates as you type.', starting: 'Starting the server, this can take a minute…', startFailed: 'The server never answered. Check the terminal output.',
  noPreview: 'To preview sites that run a server, the administrator has to set a preview address (CLOUD_PREVIEW_URL). Plain HTML pages work without it.', noProject: 'Open a file of the project first: package.json or index.html must be next to it or above it.',
  model: 'Model', askAi: 'Ask about the open file', send: 'Send', stop: 'Stop', insert: 'Insert into file', copy: 'Copy', copied: 'Copied', newChat: 'New conversation', withFile: 'Attach the open file',
  aiHint: 'The model sees the open file and your selection. It doesn’t change files itself: you insert the code you want.', noModels: 'The site has no models yet.', aiCut: 'The file is long, so the model sees only its beginning.', aiEmpty: 'The model returned an empty answer.', aiDropped: 'The connection was lost.', inserted: 'Inserted into {p}', noFile: 'Open a file first', planOnly: 'not in your plan',
  noPlan: 'Editing and the terminal are part of paid plans. For now you can view and download files.', noCloud: 'The cloud computer is unavailable right now: files open, the terminal doesn’t work.', noHelper: 'The IDE isn’t set up on the server yet. Administrator: run ide/build-helper.sh and restart the site.',
  'e.network': 'No connection to the server', 'e.helper': 'The file service isn’t answering, trying again', 'e.missing': 'File or folder not found', 'e.exists': 'That name is already taken', 'e.quota': 'The cloud computer is out of space. Delete files you don’t need.', 'e.disk': 'The server is running out of space', 'e.denied': 'You don’t have access to this file', 'e.path': 'That name or location isn’t allowed', 'e.outside': 'The link leads outside the home folder', 'e.notfile': 'This isn’t a regular file', 'e.big': 'The file is too large', 'e.plan': 'This is part of paid plans', 'e.readonly': 'This is part of paid plans', 'e.off': 'The administrator has turned the cloud computer off', 'e.query': 'The regular expression has an error', 'e.busy': 'The server is busy, try again', 'e.other': 'Server error ({s})',
};
export type Key = keyof typeof ru;

export const english = document.documentElement.lang === 'en';
const dict = english ? en : ru;
export const t = (key: Key, vars: Record<string, string | number> = {}) => dict[key].replace(/\{(\w)\}/g, (_, k) => String(vars[k] ?? ''));
export const known = (key: string): key is Key => key in dict;

// Надписи встроенного поиска редактора
export const editorPhrases: Record<string, string> = english ? {} : {
  Find: 'Найти', Replace: 'Заменить', next: 'дальше', previous: 'назад', all: 'все', 'match case': 'регистр', regexp: 'рег. выражение', 'by word': 'слово целиком',
  replace: 'заменить', 'replace all': 'заменить все', close: 'закрыть', 'Go to line': 'Перейти к строке', go: 'перейти', 'current match': 'текущее совпадение',
  'on line': 'в строке', 'replaced $ matches': 'заменено: $', 'replaced match on line $': 'заменено в строке $',
};
