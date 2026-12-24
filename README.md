# Render Messenger

Простой онлайн-мессенджер на Node.js.

## Возможности

- Регистрация пользователей
- Авторизация
- Защищённые пароли
- Общий чат в реальном времени
- История последних 100 сообщений
- PostgreSQL
- Адаптивный интерфейс

## Технологии

- Node.js
- Express
- Socket.IO
- PostgreSQL
- HTML / CSS / JavaScript

## Запуск локально

Установи зависимости:

npm install

Создай файл .env и укажи:

DATABASE_URL=your_database_url
JWT_SECRET=your_secret
PGSSL=false

Запусти:

npm start

## Развёртывание

Проект предназначен для развёртывания на Render.

Не публикуй свои секретные переменные окружения.
