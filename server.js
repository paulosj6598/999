const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const puppeteer = require("puppeteer-core");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

// ─── Estado global do bot ─────────────────────────────────────────────────────
let browser = null;
let page = null;
let logado = false;
let chatPronto = false;
let ultimoSeletorChat = null;

const EMAIL = process.env.MP_EMAIL || "";
const SENHA = process.env.MP_SENHA || "";

function esperar(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getBrowser() {
  if (browser) return browser;
  browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || "/usr/bin/chromium",
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-extensions",
      "--single-process",
    ],
  });
  return browser;
}

// ─── Função de login ──────────────────────────────────────────────────────────
async function fazerLogin(socket) {
  try {
    const br = await getBrowser();
    page = await br.newPage();

    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    );
    await page.setViewport({ width: 1280, height: 800 });

    socket.emit("bot", "🔐 Acessando Mercado Pago...");
    await page.goto("https://www.mercadopago.com.br/hub/login", {
      waitUntil: "networkidle2",
      timeout: 30000,
    });
    await esperar(2000);

    // ── E-mail ──
    socket.emit("bot", "📧 Preenchendo e-mail...");
    await page.waitForSelector(
      'input[type="email"], input[name="user_id"], input[id*="email"]',
      { timeout: 15000 }
    );
    const campoEmail = await page.$(
      'input[type="email"], input[name="user_id"], input[id*="email"]'
    );
    await campoEmail.click({ clickCount: 3 });
    await campoEmail.type(EMAIL, { delay: 60 });
    await esperar(400);
    await page.keyboard.press("Enter");
    await esperar(2500);

    // ── Senha ──
    socket.emit("bot", "🔑 Preenchendo senha...");
    await page.waitForSelector('input[type="password"]', { timeout: 15000 });
    const campoSenha = await page.$('input[type="password"]');
    await campoSenha.click({ clickCount: 3 });
    await campoSenha.type(SENHA, { delay: 60 });
    await esperar(400);
    await page.keyboard.press("Enter");
    await esperar(3000);

    // ── Verifica se pediu código ──
    const urlAtual = page.url();
    if (
      urlAtual.includes("verification") ||
      urlAtual.includes("codigo") ||
      urlAtual.includes("token") ||
      urlAtual.includes("checkpoint")
    ) {
      socket.emit("pedir_codigo", "📱 Mercado Pago pediu verificação! Digite o código que chegou por SMS ou e-mail:");
      return "aguardando_codigo";
    }

    logado = true;
    socket.emit("bot", "✅ Login feito com sucesso!");
    return "logado";
  } catch (err) {
    socket.emit("bot", `❌ Erro no login: ${err.message}`);
    return "erro";
  }
}

// ─── Enviar código de verificação ─────────────────────────────────────────────
async function enviarCodigo(socket, codigo) {
  try {
    const campoCodigo = await page.$(
      'input[type="text"], input[type="number"], input[data-testid*="code"], input[maxlength="6"]'
    );
    if (campoCodigo) {
      await campoCodigo.click({ clickCount: 3 });
      await campoCodigo.type(codigo, { delay: 80 });
      await page.keyboard.press("Enter");
      await esperar(3000);
      logado = true;
      socket.emit("bot", "✅ Código confirmado! Login realizado.");
      return true;
    }
    socket.emit("bot", "⚠️ Não achei o campo de código. Tente novamente.");
    return false;
  } catch (err) {
    socket.emit("bot", `❌ Erro ao enviar código: ${err.message}`);
    return false;
  }
}

// ─── Abrir o chat do Mercado Pago ─────────────────────────────────────────────
async function abrirChat(socket) {
  try {
    socket.emit("bot", "💬 Procurando o chat do Mercado Pago...");

    // Vai para a central de ajuda
    await page.goto("https://www.mercadopago.com.br/ajuda/", {
      waitUntil: "networkidle2",
      timeout: 20000,
    });
    await esperar(3000);

    // Lista de seletores para botão de chat
    const seletoresBtn = [
      '[data-testid*="chat"]',
      '[class*="chat-button"]',
      '[class*="help-button"]',
      'button[aria-label*="chat" i]',
      'button[aria-label*="falar" i]',
      'button[aria-label*="conversar" i]',
      'a[href*="chat"]',
      '[id*="chat-widget"]',
      "iframe[title*='chat' i]",
    ];

    let chatEncontrado = false;
    for (const sel of seletoresBtn) {
      const el = await page.$(sel);
      if (el) {
        socket.emit("bot", `🎯 Chat encontrado! Abrindo...`);
        await el.click();
        chatEncontrado = true;
        await esperar(3000);
        break;
      }
    }

    if (!chatEncontrado) {
      socket.emit("bot", "⚠️ Não encontrei o botão de chat automaticamente. Tentando pelo iframe...");
    }

    // Aguarda campo de texto do chat aparecer
    const seletoresInput = [
      'input[placeholder*="mensagem" i]',
      'input[placeholder*="escreva" i]',
      'input[placeholder*="digite" i]',
      'textarea[placeholder*="mensagem" i]',
      'textarea[placeholder*="escreva" i]',
      '[contenteditable="true"]',
      '[role="textbox"]',
      '[data-testid*="chat-input"]',
      '[data-testid*="message-input"]',
      ".chat-input input",
      ".chat-input textarea",
    ];

    for (const sel of seletoresInput) {
      try {
        await page.waitForSelector(sel, { timeout: 5000 });
        ultimoSeletorChat = sel;
        chatPronto = true;
        socket.emit("bot", "✅ Chat pronto! Pode mandar sua mensagem.");
        return true;
      } catch (_) {}
    }

    // Tenta em iframes
    const frames = page.frames();
    for (const frame of frames) {
      for (const sel of seletoresInput) {
        try {
          await frame.waitForSelector(sel, { timeout: 3000 });
          ultimoSeletorChat = sel;
          chatPronto = true;
          socket.emit("bot", "✅ Chat encontrado no iframe! Pronto para usar.");
          return true;
        } catch (_) {}
      }
    }

    socket.emit("bot", "⚠️ Chat aberto mas não achei o campo de texto. Tente enviar uma mensagem mesmo assim.");
    chatPronto = true;
    return false;
  } catch (err) {
    socket.emit("bot", `❌ Erro ao abrir chat: ${err.message}`);
    return false;
  }
}

// ─── Enviar mensagem no chat ───────────────────────────────────────────────────
async function enviarNoChat(socket, mensagem) {
  try {
    let enviado = false;

    // Tenta na página principal
    if (ultimoSeletorChat) {
      const campo = await page.$(ultimoSeletorChat);
      if (campo) {
        await campo.click();
        await esperar(200);
        await campo.type(mensagem, { delay: 40 });
        await esperar(200);
        await page.keyboard.press("Enter");
        enviado = true;
      }
    }

    // Tenta em iframes
    if (!enviado) {
      const frames = page.frames();
      for (const frame of frames) {
        const seletores = [
          'input[placeholder*="mensagem" i]',
          'textarea[placeholder*="mensagem" i]',
          '[contenteditable="true"]',
          '[role="textbox"]',
        ];
        for (const sel of seletores) {
          try {
            const campo = await frame.$(sel);
            if (campo) {
              await campo.click();
              await campo.type(mensagem, { delay: 40 });
              await frame.keyboard.press("Enter");
              enviado = true;
              break;
            }
          } catch (_) {}
        }
        if (enviado) break;
      }
    }

    if (!enviado) {
      socket.emit("bot", "⚠️ Não consegui digitar no chat. O Mercado Pago pode ter mudado a interface.");
      return;
    }

    socket.emit("bot", "📨 Mensagem enviada! Aguardando resposta...");
    await esperar(6000);

    // Captura a resposta mais recente
    const resposta = await capturarResposta();
    if (resposta) {
      socket.emit("bot", `💬 MP: ${resposta}`);
    } else {
      socket.emit("bot", "✅ Mensagem enviada! A resposta apareceu no chat (não consegui capturar o texto — tente de novo em alguns segundos).");
    }
  } catch (err) {
    socket.emit("bot", `❌ Erro ao enviar: ${err.message}`);
  }
}

// ─── Captura a última resposta do chat ────────────────────────────────────────
async function capturarResposta() {
  const seletores = [
    '[class*="message-text"]',
    '[class*="chat-message"]',
    '[data-testid*="message"] p',
    '[class*="bot-message"] p',
    '[class*="agent-message"] p',
    '[class*="message"] p',
  ];

  for (const sel of seletores) {
    try {
      const textos = await page.$$eval(sel, (els) =>
        els.map((e) => e.innerText.trim()).filter(Boolean)
      );
      if (textos.length > 0) return textos[textos.length - 1];
    } catch (_) {}
  }

  // Tenta em iframes
  const frames = page.frames();
  for (const frame of frames) {
    for (const sel of seletores) {
      try {
        const textos = await frame.$$eval(sel, (els) =>
          els.map((e) => e.innerText.trim()).filter(Boolean)
        );
        if (textos.length > 0) return textos[textos.length - 1];
      } catch (_) {}
    }
  }

  return null;
}

// ─── Socket.io ────────────────────────────────────────────────────────────────
io.on("connection", (socket) => {
  console.log("Cliente conectado:", socket.id);

  socket.emit("bot", "👋 Olá! Sou o bot do Mercado Pago.");

  if (!EMAIL || !SENHA) {
    socket.emit("bot", "⚠️ Credenciais não configuradas! Defina MP_EMAIL e MP_SENHA nas variáveis de ambiente do Railway.");
    return;
  }

  socket.emit("bot", `📋 Comandos disponíveis:\n.pg → verificar Pix recebidos\n.saldo → ver saldo\n.login → fazer login\n.chat → abrir o chat do MP\nQualquer texto → envia direto ao chat`);

  socket.on("mensagem", async (texto) => {
    const msg = texto.trim();

    // ── Comandos ──
    if (msg === ".login") {
      const resultado = await fazerLogin(socket);
      if (resultado === "logado") {
        await abrirChat(socket);
      }
      return;
    }

    if (msg === ".chat") {
      if (!logado) {
        socket.emit("bot", "⚠️ Faça login primeiro com .login");
        return;
      }
      await abrirChat(socket);
      return;
    }

    // Auto-inicia se não estiver logado
    if (!logado) {
      socket.emit("bot", "🔄 Iniciando login automaticamente...");
      const resultado = await fazerLogin(socket);
      if (resultado === "aguardando_codigo") return;
      if (resultado !== "logado") return;
      await abrirChat(socket);
    }

    if (!chatPronto) {
      await abrirChat(socket);
    }

    // Expande comandos
    let mensagem = msg;
    if (msg === ".pg") {
      mensagem = "Recebi algum Pix hoje? Me mostre os Pix recebidos mais recentes com valor, quem enviou e horário.";
    } else if (msg === ".saldo") {
      mensagem = "Qual é o meu saldo atual no Mercado Pago?";
    }

    await enviarNoChat(socket, mensagem);
  });

  // Recebe código de verificação 2FA
  socket.on("codigo", async (codigo) => {
    const ok = await enviarCodigo(socket, codigo);
    if (ok) await abrirChat(socket);
  });

  socket.on("disconnect", () => {
    console.log("Cliente desconectado:", socket.id);
  });
});

// ─── Inicia servidor ──────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
});
