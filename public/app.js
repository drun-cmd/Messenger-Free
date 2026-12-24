const authSection = document.getElementById("auth");
const chatSection = document.getElementById("chat");

const authForm = document.getElementById("authForm");
const authTitle = document.getElementById("authTitle");
const authButton = document.getElementById("authButton");
const switchAuth = document.getElementById("switchAuth");

const usernameInput = document.getElementById("username");
const passwordInput = document.getElementById("password");

const authError = document.getElementById("authError");
const chatError = document.getElementById("chatError");

const currentUser = document.getElementById("currentUser");
const messagesContainer = document.getElementById("messages");

const messageForm = document.getElementById("messageForm");
const messageInput = document.getElementById("messageInput");
const logoutButton = document.getElementById("logout");

const adminPanel = document.getElementById("adminPanel");
const adminUsers = document.getElementById("adminUsers");
const adminUsersCount = document.getElementById("adminUsersCount");
const adminMessagesCount = document.getElementById("adminMessagesCount");
const adminError = document.getElementById("adminError");
const refreshAdmin = document.getElementById("refreshAdmin");

let isRegister = false;
let token = localStorage.getItem("messenger_token");
let user = null;
let socket = null;

function showError(element, message) {
  if (element) {
    element.textContent = message || "";
  }
}

function setAuthMode(register) {
  isRegister = register;

  authTitle.textContent = register
    ? "Создание аккаунта"
    : "Добро пожаловать!";

  authButton.textContent = register
    ? "Зарегистрироваться"
    : "Войти";

  switchAuth.textContent = register
    ? "Уже есть аккаунт? Войти"
    : "Нет аккаунта? Зарегистрироваться";

  showError(authError, "");
}

switchAuth.addEventListener("click", () => {
  setAuthMode(!isRegister);
});

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }
  });

  let data = {};

  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    const error = new Error(data.error || "Произошла ошибка");
    error.status = response.status;
    throw error;
  }

  return data;
}

// Вход и регистрация
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  authButton.disabled = true;
  showError(authError, "Подключение...");

  try {
    const endpoint = isRegister
      ? "/api/register"
      : "/api/login";

    const data = await api(endpoint, {
      method: "POST",
      body: JSON.stringify({
        username: usernameInput.value,
        password: passwordInput.value
      })
    });

    token = data.token;
    user = data.user;

    localStorage.setItem("messenger_token", token);
    passwordInput.value = "";

    await enterChat();
  } catch (error) {
    showError(authError, error.message);
  } finally {
    authButton.disabled = false;
  }
});

function formatTime(date) {
  return new Date(date).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

// Отображение сообщения
function renderMessage(message) {
  const welcome = messagesContainer.querySelector(".welcome");

  if (welcome) {
    welcome.remove();
  }

  const element = document.createElement("div");
  element.className = "message";

  if (user && message.username === user.username) {
    element.classList.add("mine");
  }

  const username = document.createElement("div");
  username.className = "message-user";
  username.textContent = message.username;

  const content = document.createElement("div");
  content.className = "message-content";
  content.textContent = message.content;

  const time = document.createElement("div");
  time.className = "message-time";
  time.textContent = formatTime(message.created_at);

  element.appendChild(username);
  element.appendChild(content);
  element.appendChild(time);

  messagesContainer.appendChild(element);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Загрузка истории
async function loadMessages() {
  const messages = await api("/api/messages");

  messagesContainer.innerHTML = "";

  if (!messages.length) {
    messagesContainer.innerHTML = `
      <div class="welcome">
        <h3>Добро пожаловать в Messenger!</h3>
        <p>Напиши первое сообщение 👋</p>
      </div>
    `;
    return;
  }

  messages.forEach(renderMessage);
}

// Вход в чат
async function enterChat() {
  let data;

  // Проверка авторизации отдельно от загрузки сообщений
  try {
    data = await api("/api/me");
  } catch (error) {
    if (error.status === 401) {
      logout();
      showError(authError, "Сессия истекла. Войди снова.");
      return;
    }

    showError(authError, "Не удалось проверить авторизацию: " + error.message);
    return;
  }

  user = data.user;

  authSection.classList.add("hidden");
  chatSection.classList.remove("hidden");

  currentUser.textContent = `Вы вошли как ${user.username}`;

  // Админ-панель показывается только администратору
  if (adminPanel) {
    adminPanel.classList.toggle("hidden", user.role !== "admin");
  }

  // Ошибка истории больше не вызывает logout
  try {
    await loadMessages();
    showError(chatError, "");
  } catch (error) {
    showError(chatError, "Не удалось загрузить сообщения: " + error.message);
  }

  connectSocket();

  if (user.role === "admin") {
    loadAdminOverview();
  }
}

// Подключение чата
function connectSocket() {
  if (socket) {
    socket.disconnect();
  }

  socket = io({
    auth: { token }
  });

  socket.on("connect", () => {
    showError(chatError, "");
  });

  socket.on("new_message", (message) => {
    renderMessage(message);
  });

  socket.on("connect_error", () => {
    showError(chatError, "Потеряно соединение с сервером");
  });

  socket.on("chat_error", (message) => {
    showError(chatError, message);
  });
}

// Отправка сообщения
messageForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const content = messageInput.value.trim();

  if (!content) return;

  if (!socket || !socket.connected) {
    showError(chatError, "Нет подключения к чату");
    return;
  }

  socket.emit("send_message", content);

  messageInput.value = "";
  messageInput.focus();

  showError(chatError, "");
});

// Загрузка админ-панели
async function loadAdminOverview() {
  if (!user || user.role !== "admin") return;

  showError(adminError, "Загрузка...");

  try {
    const data = await api("/api/admin/overview");

    adminUsersCount.textContent = data.stats.users;
    adminMessagesCount.textContent = data.stats.messages;

    adminUsers.innerHTML = "";

    if (!data.users.length) {
      adminUsers.textContent = "Пользователей пока нет";
    } else {
      data.users.forEach((item) => {
        const row = document.createElement("div");
        row.className = "admin-user";

        const info = document.createElement("div");
        info.className = "admin-user-info";

        const name = document.createElement("strong");
        name.textContent = item.display_name || item.username;

        const username = document.createElement("span");
        username.textContent = "@" + item.username;

        info.appendChild(name);
        info.appendChild(username);

        const role = document.createElement("span");
        role.className = "admin-role";
        role.textContent = item.role === "admin"
          ? "Администратор"
          : "Пользователь";

        row.appendChild(info);
        row.appendChild(role);

        adminUsers.appendChild(row);
      });
    }

    showError(adminError, "");
  } catch (error) {
    showError(adminError, error.message);
  }
}

if (refreshAdmin) {
  refreshAdmin.addEventListener("click", loadAdminOverview);
}

// Выход
function logout() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  token = null;
  user = null;

  localStorage.removeItem("messenger_token");

  chatSection.classList.add("hidden");
  authSection.classList.remove("hidden");

  if (adminPanel) {
    adminPanel.classList.add("hidden");
  }

  messagesContainer.innerHTML = `
    <div class="welcome">
      <h3>Добро пожаловать в Messenger!</h3>
      <p>Напиши первое сообщение 👋</p>
    </div>
  `;

  showError(chatError, "");
  showError(adminError, "");

  setAuthMode(false);
}

logoutButton.addEventListener("click", logout);

// Автоматическая проверка сессии
async function initialize() {
  if (token) {
    await enterChat();
  }
}

initialize();
