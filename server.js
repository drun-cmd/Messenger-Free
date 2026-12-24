const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "development-secret-change-me";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "true"
    ? { rejectUnauthorized: false }
    : false
});

app.set("trust proxy", 1);
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200
}));

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      username VARCHAR(24) UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name VARCHAR(80),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role VARCHAR(16) NOT NULL DEFAULT 'user'
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      username VARCHAR(24) NOT NULL,
      content VARCHAR(2000) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const adminPassword = process.env.ADMIN_PASSWORD;

  if (adminPassword) {
    if (adminPassword.length < 12) {
      throw new Error("ADMIN_PASSWORD должен содержать минимум 12 символов");
    }

    const passwordHash = await bcrypt.hash(adminPassword, 12);

    await pool.query(`
      INSERT INTO users (username, password_hash, display_name, role)
      VALUES ('admin', $1, 'Администратор', 'admin')
      ON CONFLICT (username)
      DO UPDATE SET
        password_hash = EXCLUDED.password_hash,
        role = 'admin',
        display_name = 'Администратор'
    `, [passwordHash]);

    console.log("Admin account configured");
  }

  console.log("Database initialized");
}

function createToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username
    },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

// Проверка токена и актуальной роли из базы данных
async function authenticate(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Требуется авторизация"
    });
  }

  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET);

    const result = await pool.query(
      `SELECT id, username, display_name, role
       FROM users
       WHERE id = $1`,
      [payload.id]
    );

    if (!result.rows.length) {
      return res.status(401).json({
        error: "Аккаунт не найден"
      });
    }

    req.user = result.rows[0];
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" ||
        error.name === "TokenExpiredError") {
      return res.status(401).json({
        error: "Недействительный или просроченный токен"
      });
    }

    console.error("Authentication error:", error);

    return res.status(500).json({
      error: "Ошибка авторизации"
    });
  }
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({
      error: "Недостаточно прав"
    });
  }

  next();
}

// Регистрация
app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "")
      .trim()
      .toLowerCase();

    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Имя: 3–24 символа, только буквы, цифры и _"
      });
    }

    if (username === "admin") {
      return res.status(400).json({
        error: "Это имя пользователя зарезервировано"
      });
    }

    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({
        error: "Пароль должен содержать от 6 до 128 символов"
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (username, password_hash, role)
       VALUES ($1, $2, 'user')
       RETURNING id, username, display_name, role`,
      [username, hash]
    );

    const user = result.rows[0];

    return res.status(201).json({
      token: createToken(user),
      user
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({
        error: "Это имя уже занято"
      });
    }

    console.error("Registration error:", error);

    return res.status(500).json({
      error: "Ошибка регистрации"
    });
  }
});

// Вход
app.post("/api/login", async (req, res) => {
  try {
    const username = String(req.body.username || "")
      .trim()
      .toLowerCase();

    const password = String(req.body.password || "");

    const result = await pool.query(
      `SELECT id, username, display_name, password_hash, role
       FROM users
       WHERE username = $1`,
      [username]
    );

    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({
        error: "Неверное имя пользователя или пароль"
      });
    }

    return res.json({
      token: createToken(user),
      user: {
        id: user.id,
        username: user.username,
        display_name: user.display_name,
        role: user.role
      }
    });
  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      error: "Ошибка входа"
    });
  }
});

// Текущий пользователь
app.get("/api/me", authenticate, (req, res) => {
  res.json({
    user: req.user
  });
});

// История сообщений
app.get("/api/messages", authenticate, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT id, username, content, created_at
      FROM messages
      ORDER BY created_at DESC
      LIMIT 100
    `);

    res.json(result.rows.reverse());
  } catch (error) {
    console.error("Messages error:", error);

    res.status(500).json({
      error: "Не удалось загрузить сообщения"
    });
  }
});

// Админская статистика и список пользователей
app.get("/api/admin/overview", authenticate, requireAdmin, async (req, res) => {
  try {
    const [usersCount, messagesCount, users] = await Promise.all([
      pool.query("SELECT COUNT(*) FROM users"),
      pool.query("SELECT COUNT(*) FROM messages"),
      pool.query(`
        SELECT id, username, display_name, role, created_at
        FROM users
        ORDER BY created_at DESC
        LIMIT 100
      `)
    ]);

    res.json({
      stats: {
        users: Number(usersCount.rows[0].count),
        messages: Number(messagesCount.rows[0].count)
      },
      users: users.rows
    });
  } catch (error) {
    console.error("Admin overview error:", error);

    res.status(500).json({
      error: "Не удалось загрузить статистику"
    });
  }
});

// Socket.IO: проверка токена
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error("Требуется авторизация"));
    }

    const payload = jwt.verify(token, JWT_SECRET);

    const result = await pool.query(
      "SELECT id, username FROM users WHERE id = $1",
      [payload.id]
    );

    if (!result.rows.length) {
      return next(new Error("Аккаунт не найден"));
    }

    socket.user = result.rows[0];
    next();
  } catch {
    next(new Error("Недействительный токен"));
  }
});

// Чат в реальном времени
io.on("connection", (socket) => {
  console.log(`${socket.user.username} connected`);

  socket.on("send_message", async (content) => {
    try {
      if (typeof content !== "string") return;

      content = content.trim();

      if (!content || content.length > 2000) return;

      const result = await pool.query(
        `INSERT INTO messages (user_id, username, content)
         VALUES ($1, $2, $3)
         RETURNING id, username, content, created_at`,
        [
          socket.user.id,
          socket.user.username,
          content
        ]
      );

      io.emit("new_message", result.rows[0]);
    } catch (error) {
      console.error("Message error:", error);

      socket.emit(
        "chat_error",
        "Не удалось отправить сообщение"
      );
    }
  });

  socket.on("disconnect", () => {
    console.log(`${socket.user.username} disconnected`);
  });
});

// Проверка сервера
app.get("/health", (req, res) => {
  res.json({
    status: "online"
  });
});

async function start() {
  try {
    await initializeDatabase();

    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Messenger running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Startup error:", error);
    process.exit(1);
  }
}

start();
start();
