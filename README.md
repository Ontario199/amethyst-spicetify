# Amethyst

Тема для настольного Spotify на Windows через Spicetify. Поддерживает обои из картинок, GIF и видео, ручную и автоматическую палитру, затемнение обоев и свечение обложки в ритм музыки.

## Установка на Windows

1. Установи настольный Spotify и [Spicetify](https://spicetify.app/docs/getting-started). Если Spicetify уже стоит, переходи к следующему шагу.
2. Скачай `Amethyst-Windows.zip` из [последнего релиза](https://github.com/Ontario199/amethyst-spicetify/releases/latest) и распакуй архив.
3. Запусти `install.cmd`. Установщик сам скопирует тему, скачает нужные файлы видеоконвертера и перезапустит Spotify.

Кнопки выбора палитры и обоев появятся слева от поиска. Установка новой версии сохраняет ранее выбранные обои и настройки. Если обновление Spotify сняло тему, запусти `install.cmd` ещё раз.

## Переключение темы

В PowerShell выбери другую тему Spicetify командой `spicetify config current_theme ИМЯ_ТЕМЫ`, затем запусти `spicetify apply`. Чтобы вернуться к штатному Spotify, используй `spicetify restore`.

## Ускоренный конвертер видео

Встроенный конвертер работает без дополнительных программ. Для конвертации с сохранением исходного разрешения и частоты кадров можно подключить локальный FFmpeg. Нужны Node.js и `ffmpeg.exe` с `ffprobe.exe` в той же папке. Запусти следующие команды из папки Amethyst.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\native\install.ps1 -FFmpeg 'C:\ffmpeg\bin\ffmpeg.exe'
spicetify apply
```

Флаг `-EnableStartup` добавляет запуск помощника при входе в Windows.

## Устройство темы

[Карта интерфейса](UI-MAP.md) описывает параметры панелей, обоев, текста и анимаций. Установщик сверяет контрольные суммы файлов браузерного конвертера. Их источник — пакет [@ffmpeg/core 0.12.10](https://www.npmjs.com/package/@ffmpeg/core/v/0.12.10) под лицензией GPL-2.0-or-later.
