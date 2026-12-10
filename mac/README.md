# Пульт для macOS

Обёртка на Electron: открывает https://effremvibe.github.io/tasks/ в своём окне и добавляет
значок в строке меню, мини-виджет поверх окон, уведомления macOS и автозапуск.
Содержимое приложения обновляется само при пуше в репозиторий; эту обёртку пересобирают,
только если меняется поведение окна.

Сборка (Apple Silicon):

    npm i -D electron@44.11.5 @electron/packager@20.3.1
    npx electron-packager . "Пульт" --platform=darwin --arch=arm64 --icon=icon.icns --app-bundle-id=com.effremvibe.pult --out=out

После установки в «Программы» на Mac один раз:

    xattr -cr /Applications/Пульт.app && codesign --force --deep --sign - /Applications/Пульт.app
