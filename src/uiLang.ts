export let isRu=localStorage.getItem('portico.ui.language')!=='en';document.documentElement.lang=isRu?'ru':'en';export function toggleLanguage(){isRu=!isRu;localStorage.setItem('portico.ui.language',isRu?'ru':'en');document.documentElement.lang=isRu?'ru':'en';window.dispatchEvent(new Event('portico-language'))}
const pairs=`Import…|Импорт…
Interface language|Язык интерфейса
MobaXterm: bookmarks only; passwords are not imported.|MobaXterm: импортируются только закладки, без паролей.
Open MobaXterm file…|Открыть файл MobaXterm…
Add tunnel|Добавить туннель
Agent access|Доступ агента
Answer|Ответить
Approve exact task once · saved login password · password-only sudo (no MFA)|Одно подтверждение на задачу · пароль входа · sudo без MFA
Authentication|Аутентификация
Cancel|Отмена
Clear saved credentials on Save|Удалить сохранённые реквизиты при сохранении
Clear viewport|Очистить экран
Close|Закрыть
Collapse folders|Свернуть папки
Conn|Соединение
Connect manually first and verify the host fingerprint, including the jump host if used.|Сначала подключитесь вручную и сверьте отпечаток ключа сервера, включая промежуточный сервер.
Copy all output|Скопировать весь вывод
Create a session with “New session”|Для создания подключения нажмите «Новое подключение»
Destination|Назначение
Disabled|Отключено
Discard recording|Отменить запись
Duplicate|Дублировать
Dynamic SOCKS5 (D)|Динамический SOCKS5 (D)
Edit|Изменить
Enable unencrypted auto-login|Разрешить автоматический вход без шифрования
Enrolled helper: separate saved sudo password|Серверная служба: отдельный пароль sudo
Enrolled helper: use the saved SSH password|Серверная служба: пароль SSH
Execute|Выполнить
Expand folders|Развернуть папки
Export sessions JSON…|Экспортировать подключения в JSON…
Find… (Ctrl+Shift+F)|Найти… (Ctrl+Shift+F)
Folder|Папка
Host|Сервер
Import / Export sessions|Импорт и экспорт подключений
Import / Export sessions…|Импорт и экспорт подключений…
Import Portico JSON…|Открыть JSON Portico…
Import from PuTTY (registry)|Импорт из PuTTY (реестр)
Jump host|Промежуточный сервер
Jump host:port|Промежуточный сервер:порт
Jump user / password|Пользователь и пароль промежуточного сервера
Key file|Файл ключа
Listen|Прослушивание
Loading…|Загрузка…
Local (L)|Локальный (L)
Log|Журнал
Macros|Макросы
MultiExec|Групповой ввод
Name|Название
Network and port scanners arrive in later phases.|Сканеры сети и портов пока недоступны.
New folder|Новая папка
New session|Новое подключение
No SSH sessions|Нет SSH-подключений
No active tunnels|Нет активных туннелей
No macros yet|Макросов пока нет
No matching sessions|Подключения не найдены
Open an SSH session to browse its files.|Откройте SSH-подключение для просмотра файлов.
Open tabs|Открытые вкладки
Passphrase|Пароль ключа
Password|Пароль
Password (auto-login)|Пароль для автовхода
Paste|Вставить
Port|Порт
Portico 0.1 — early preview|Portico 0.1 — предварительная версия
Portico hit an unexpected error|В Portico произошла ошибка
Private key file|Файл закрытого ключа
Protocol|Протокол
Recent activity|Последние действия
Recent sessions|Недавние подключения
Record: start, type in the selected terminal, stop & save. Play: sends the recorded keystrokes to the focused terminal.|Начните запись, введите команды в терминале и сохраните. При воспроизведении ввод отправляется в активный терминал.
Reload window|Перезагрузить окно
Remote (R)|Удалённый (R)
Remote host *|Удалённый сервер *
Remove stored sudo password|Удалить сохранённый пароль sudo
Revoke access and disconnect|Отозвать доступ и отключить
Right-click to create or import sessions.|Щёлкните правой кнопкой для создания или импорта подключений.
SSH agent|Агент SSH
SSH tunneling (port forwarding)|SSH-туннели (проброс портов)
Save|Сохранить
Save & Connect|Сохранить и подключиться
Save output to file…|Сохранить вывод в файл…
Saved macros|Сохранённые макросы
Saved sessions|Сохранённые подключения
Select a profile…|Выберите профиль…
Server already authorizes the action (no password)|Сервер разрешает операцию без пароля
Session|Подключение
Session log|Журнал подключений
Session name|Название подключения
Sessions|Подключения
Share selected session…|Предоставить доступ…
Status|Состояние
Stop|Остановить
Stop & Save|Остановить и сохранить
Telnet sends this password over an unencrypted connection.|Telnet передаёт этот пароль без шифрования.
Terminal and session workspace|Терминал и управление подключениями
The interface was kept alive so saved data is not lost. You can retry, or reload the window.|Сохранённые данные не потеряны. Повторите попытку или перезагрузите окно.
The invitation is consumed on first use. Do not share its contents.|Приглашение одноразовое. Не передавайте его содержимое.
The server supplied these questions. Enter only credentials intended for this host.|Эти вопросы прислал сервер. Вводите только предназначенные для него данные.
Theme|Тема
Tools|Инструменты
Traffic|Трафик
Try again|Повторить
Type|Тип
User|Пользователь
View sidebar|Боковая панель
⏺ Record new macro|⏺ Записать макрос
▣ Start local terminal|▣ Открыть локальный терминал
● REC|● Запись
⥯ Import / Export sessions|⥯ Импорт и экспорт подключений
📂 SFTP browser|📂 Файлы SFTP
🔀 SSH tunneling (port forwarding)|🔀 SSH-туннели (проброс портов)
🖧 New session|🖧 Новое подключение
A folder with this name already exists.|Папка с таким именем уже существует.
Access granted.|Доступ предоставлен.
Access revoked.|Доступ отозван.
Action denied or unavailable. Check the selected profile, saved credential and helper certificate.|Действие отклонено или недоступно. Проверьте профиль, сохранённый пароль и сертификат службы.
Choose download folder|Выберите папку загрузки
Clear filter|Очистить фильтр
Client paired|Клиент подключён
Close agent access|Закрыть окно доступа агента
Collapse|Свернуть
Collapse all folders|Свернуть все папки
Create|Создать
Cycle split: 1 → 2h → 2v → 4|Переключить раскладку: 1 → 2h → 2v → 4
Delete|Удалить
Delete saved items?|Удалить выбранные элементы?
Destination port|Порт назначения
Dismiss error|Скрыть ошибку
Dynamic (SOCKS5)|Динамический (SOCKS5)
Edit session|Изменить подключение
Expand|Развернуть
Expand all folders|Развернуть все папки
Failed to start tunnel|Не удалось открыть туннель
Filter sessions|Фильтр подключений
Filter sessions…|Фильтр подключений…
Find…|Найти…
Folder name|Название папки
Home|Главная
Listen port|Локальный порт
Local|Локальный
Macro name|Название макроса
Multi-execution: send only to confirmed panes of this tab (Ctrl+Shift+M)|Групповой ввод только в выбранные панели вкладки (Ctrl+Shift+M)
New local terminal (Ctrl+Shift+T)|Новый локальный терминал (Ctrl+Shift+T)
Next (Enter)|Далее (Enter)
No events yet|Событий пока нет
Open an SSH session first|Сначала откройте SSH-подключение
Parent directory|Родительская папка
Passwords and key passphrases are omitted by default.|По умолчанию пароли и пароли ключей не экспортируются.
Play in the focused pane only|Воспроизвести только в активной панели
Previous (Shift+Enter)|Назад (Shift+Enter)
Refresh|Обновить
Remote|Удалённый
Rename item|Переименовать
Resize sidebar|Изменить ширину панели
SSH authentication|Аутентификация SSH
Saved — leave untouched to keep|Уже сохранён — оставьте поле без изменений
Separate credential removed.|Отдельный пароль удалён.
Session actions|Действия с подключением
Settings|Настройки
Sidebar|Боковая панель
The file will contain readable passwords. A native confirmation is required.|В файле будут открытые пароли. Потребуется отдельное подтверждение.
Toggle light/dark theme|Сменить тему
Tunneling|Туннели
Upload file here|Загрузить файл сюда
User sessions|Подключения пользователя
Username (auto-login)|Пользователь для автовхода
Username (domain\\user)|Пользователь (домен\\имя)
Username *|Пользователь *
Waiting for client|Ожидание клиента
X server|Сервер X11
hostname or IP|Имя сервера или IP
🌙 Switch to dark theme|🌙 Тёмная тема
☀ Switch to light theme|☀ Светлая тема
Include passwords in this export only|Включить пароли только в этот экспорт
Saved SSH password profile|Сохранённый SSH-профиль с паролем
Sudo policy|Правила sudo
Access duration|Срок доступа
Start a new session|Новое подключение
Show/hide sidebar|Показать или скрыть боковую панель
Home tab|Главная вкладка
SSH tunneling|Туннели SSH
Settings are not implemented in this build|Настройки пока недоступны
X11 server is not implemented in this build|Сервер X11 пока недоступен
Trusted helper certificate (public PEM, obtained from administrator)|Сертификат серверной службы (публичный PEM от администратора)
Separate sudo password (blank to keep current)|Отдельный пароль sudo (оставьте поле пустым, чтобы сохранить текущий)
Hermes MCP configuration (paths only)|Конфигурация MCP для Hermes (только пути)`;
const dict=new Map(pairs.split('\n').map(s=>s.split('|') as [string,string]));export function t(s:string){return isRu?dict.get(s)??s:s}
