# Amethyst

Тема для настольного Spotify на Windows через Spicetify (и расширение для Spotify Web). Поддерживает обои из картинок, GIF и видео, режим живого цветного ASCII, 63 встроенные анимированные ASCII-сцены (включая аудио-эквалайзеры), ручную и автоматическую палитру с 6 извлечёнными оттенками, стеклянные панели (Glassmorphism), адаптивный FPS и свечение обложки в ритм музыки.

## Установка на Windows

Скачай и запусти [Install-Amethyst.cmd](https://github.com/Ontario199/amethyst-spicetify/releases/latest/download/Install-Amethyst.cmd) или вставь эту строку в обычный PowerShell:

```powershell
$setup = Join-Path ([IO.Path]::GetTempPath()) ("Amethyst-Setup-" + [guid]::NewGuid().ToString("N") + ".ps1"); try { Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Ontario199/amethyst-spicetify/main/install-online.ps1 -OutFile $setup -ErrorAction Stop; powershell.exe -NoProfile -ExecutionPolicy Bypass -File $setup } finally { Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue }
```

Установщик добавит недостающие Spotify и Spicetify через WinGet, скачает и проверит архив последнего релиза и применит тему. При первой установке Spotify войди в аккаунт, оставь клиент открытым минимум минуту и нажми Enter в окне установщика. Повторный запуск обновляет тему с сохранением обоев, палитры и пресетов. [Первый запуск Spotify и Spicetify](https://spicetify.app/docs/getting-started)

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

Встроенный конвертер работает без дополнительных программ, а свечение обложки по умолчанию использует анализ трека Spotify. Локальный помощник на Node.js добавляет:
- **Живой системный звук (WASAPI Loopback, 24-полосный FFT)** без готовых бинарников (компилируется системным `csc.exe` при первом запуске) — визуализатор и эквалайзер работают на любых треках, локальных файлах и подкастах.
- **Ускоренную конвертацию видео через локальный FFmpeg** (опционально, нужны `ffmpeg.exe` и `ffprobe.exe` в одной папке).

Запусти из папки Amethyst (флаг `-FFmpeg` можно не указывать, если нужен только живой звук):

```powershell
# Только живой звук WASAPI:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\install.ps1 -EnableStartup

# Живой звук + ускоренный видеоконвертер:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\install.ps1 -FFmpeg 'C:\ffmpeg\bin\ffmpeg.exe' -EnableStartup
spicetify apply
```

Флаг `-EnableStartup` добавляет запуск помощника при входе в Windows.

## Устройство темы

[Карта интерфейса](UI-MAP.md) описывает параметры панелей, обоев, ASCII-сцен, текста и анимаций. Установщик сверяет контрольные суммы файлов браузерного конвертера. Их источник — пакет [@ffmpeg/core 0.12.10](https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10) под лицензией GPL-2.0-or-later.
