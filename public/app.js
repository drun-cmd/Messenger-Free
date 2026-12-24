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

let isRegister = false;
let token = localStorage.getItem("messenger_token");
let user = null;
let socket = null;

function showError(element, message) {
  element.textContent = message;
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

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Произошла ошибка");
  }

  return data;
}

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

async function loadMessages() {
  const messages = await api("/api/messages");

  messagesContainer.innerHTML = "";

  if (messages.length === 0) {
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

async function enterChat() {
  try {
    const data = await api("/api/me");

    user = data.user;

    authSection.classList.add("hidden");
    chatSection.classList.remove("hidden");

    currentUser.textContent = `Вы вошли как ${user.username}`;

    await loadMessages();

    connectSocket();
  } catch (error) {
    logout();
    showError(authError, "Сессия истекла. Войди снова.");
  }
}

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

messageForm.addEventListener("submit", (event) => {
  event.preventDefault();

  const content = messageInput.value.trim();

  if (!content || !socket || !socket.connected) {
    showError(chatError, "Нет подключения к чату");
    return;
  }

  socket.emit("send_message", content);

  messageInput.value = "";
  messageInput.focus();
  showError(chatError, "");
});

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

  messagesContainer.innerHTML = `
    <div class="welcome">
      <h3>Добро пожаловать в Messenger!</h3>
      <p>Напиши первое сообщение 👋</p>
    </div>
  `;

  setAuthMode(false);
}

logoutButton.addEventListener("click", logout);

async function initialize() {
  if (token) {
    await enterChat();
  }
}

initialize();
