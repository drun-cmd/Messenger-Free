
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
app.use(express.json());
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
    CREATE TABLE IF NOT EXISTS messages (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
      username VARCHAR(24) NOT NULL,
      content VARCHAR(2000) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  console.log("Database initialized");
}

function createToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

function authenticate(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({
      error: "Требуется авторизация"
    });
  }

  try {
    req.user = jwt.verify(header.slice(7), JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "Недействительный токен"
    });
  }
}

// Регистрация
app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Имя: 3–24 символа, только буквы, цифры и _"
      });
    }

    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({
        error: "Пароль должен содержать от 6 до 128 символов"
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users (username, password_hash)
       VALUES ($1, $2)
       RETURNING id, username`,
      [username, hash]
    );

    const user = result.rows[0];

    return res.status(201).json({
      token: createToken(user),
      user: {
        id: user.id,
        username: user.username
      }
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
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    const result = await pool.query(
      "SELECT * FROM users WHERE username = $1",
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
        username: user.username
      }
    });

  } catch (error) {
    console.error("Login error:", error);

    return res.status(500).json({
      error: "Ошибка входа"
    });
  }
});

// Проверка авторизации
app.get("/api/me", authenticate, (req, res) => {
  res.json({
    user: req.user
  });
});

// Загрузка сообщений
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

// Авторизация Socket.IO
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth.token;

    if (!token) {
      return next(new Error("Требуется авторизация"));
    }

    socket.user = jwt.verify(token, JWT_SECRET);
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
