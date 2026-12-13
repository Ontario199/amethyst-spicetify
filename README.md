# Amethyst

Тема для настольного Spotify на Windows через Spicetify (и расширение для Spotify Web). Поддерживает обои из картинок, GIF и видео, режим живого цветного ASCII, 63 встроенные анимированные ASCII-сцены (включая аудио-эквалайзеры), ручную и автоматическую палитру с 6 извлечёнными оттенками, стеклянные панели (Glassmorphism), адаптивный FPS и свечение обложки в ритм музыки.

## Установка на Windows

Скачай и запусти [Install-Amethyst.cmd](https://github.com/Ontario199/amethyst-spicetify/releases/latest/download/Install-Amethyst.cmd) или вставь эту строку в обычный PowerShell:

```powershell
$setup = Join-Path ([IO.Path]::GetTempPath()) ("Amethyst-Setup-" + [guid]::NewGuid().ToString("N") + ".ps1"); try { Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Ontario199/amethyst-spicetify/main/install-online.ps1 -OutFile $setup -ErrorAction Stop; powershell.exe -NoProfile -ExecutionPolicy Bypass -File $setup } finally { Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue }
```

Установщик добавит недостающие Spotify и Spicetify через WinGet, скачает и проверит архив последнего релиза и применит тему. При первой установке Spotify войди в аккаунт, оставь клиент открытым минимум минуту и нажми Enter в окне установщика. Повторный запуск обновляет тему с сохранением обоев, палитры и пресетов. [Первый запуск Spotify и Spicetify](https://spicetify.app/docs/getting-started)

Для свечения обложки и музыкальных фонов под звук компьютера ответь **Y** на вопрос `Enable live audio and automatic startup? [y/N]` и нажми Enter. Установщик при необходимости добавит Node.js LTS через WinGet и настроит запуск помощника при входе в Windows. Если просто нажать Enter, установка продолжится без настройки помощника. При обновлении уже настроенный автозапуск сохраняется.

Помощник анализирует звук всех приложений на основном устройстве вывода Windows. Микрофон не используется. В тему передаются только уровни 24 частотных полос по локальному соединению. Запись звука на диск не ведётся.

После успешной быстрой установки или обновления откроется канал [Q-Tunnel NEWS](https://t.me/QTunnel_news).

Если Spotify и Spicetify уже стоят, можно установить тему вручную. Распакуй `Amethyst-Windows.zip` и запусти `install.cmd`. [Релизы Amethyst](https://github.com/Ontario199/amethyst-spicetify/releases/latest)

Кнопки выбора палитры (`Ctrl+Alt+P`) и обоев/сцен (`Ctrl+Alt+W`) появятся слева от поиска. Пауза анимации фона — `Alt+Shift+P`.

### Автоматическое восстановление после обновлений Spotify

Если обновление Spotify сняло тему, запусти `install.cmd` ещё раз или включи фоновую авто-переустановку (проверяет обновление раз в 10 минут, когда Spotify закрыт):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -EnableAutoReapply
```

Чтобы отключить задачу планировщика, используй `-DisableAutoReapply`.

Внизу меню палитры есть раздел «Пресеты» с избранным (★) и кнопкой случайного пресета. Введи название и нажми «Сохранить», чтобы запомнить палитру, яркость, затемнение, стеклянные панели, сцену и обои.

## Блокировка рекламы (QAdBlock)

Amethyst включает блокировщик рекламы QAdBlock: он ставится вместе с темой. Кнопка со щитом справа от кнопок палитры и фона открывает окно управления. В окне можно выключить блокировку целиком или отдельные уровни, посмотреть счётчики и включить журнал отладки. На Premium блокировщик ничего не делает. Устройство, тесты и откат описаны в [QADBLOCK.md](QADBLOCK.md).

## Веб-плеер

Amethyst Web загружается как отдельное расширение Chrome или Edge. Подробности установки и форматы видеообоев описаны в [инструкции веб-версии](web/README.md).

## Переключение темы

В PowerShell выбери другую тему Spicetify командой `spicetify config current_theme ИМЯ_ТЕМЫ`, затем запусти `spicetify apply`. Чтобы вернуться к штатному Spotify, используй `spicetify restore`.

## Нативный помощник: живой звук WASAPI и ускоренный видеоконвертер

Включи трек, разверни Spotify и открой **Ctrl+Alt+W → Сцены → Аудио**. Надпись **WASAPI Live (системный звук)** означает, что тема получает данные от помощника. В диспетчере задач помощник виден как `node.exe`, а при подключении темы появляется `audio-….exe`. При сворачивании окна или при отключённых в Windows анимациях тема останавливает захват. Для свечения открой обложку в правой панели и проверь, что Spotify играет на основном устройстве вывода этого ПК.

Если помощник недоступен, тема попробует получить анализ трека у Spotify. Он доступен не для всех треков. Без сигнала сцены используют фоновую анимацию, а свечение обложки остаётся статичным. Чтобы подключить помощник после установки, запусти `Install-Amethyst.cmd` ещё раз и ответь **Y**.

При ручной установке из распакованного архива можно выбрать один из вариантов.

```powershell
# Тема с анализом звука и автозапуском помощника
.\install.cmd -EnableAudio

# Пропустить настройку помощника, сохранив существующие параметры
.\install.cmd -SkipAudioSetup

# Добавить ускоренную конвертацию к уже установленной теме
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\install.ps1 -FFmpeg 'C:\ffmpeg\bin\ffmpeg.exe' -SetupAudio -EnableStartup
spicetify apply
```

Для ускоренной конвертации нужны `ffmpeg.exe` и `ffprobe.exe` в одной папке. Встроенный конвертер работает без них. Чтобы убрать автозапуск помощника, открой `shell:startup` через Win+R, удали только `Amethyst Video Converter.vbs` и выйди из сеанса Windows.

## Устройство темы

[Карта интерфейса](UI-MAP.md) описывает параметры панелей, обоев, ASCII-сцен, текста и анимаций. Установщик сверяет контрольные суммы файлов браузерного конвертера. Их источник — пакет [@ffmpeg/core 0.12.10](https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10) под лицензией GPL-2.0-or-later.
