// Cria o .env da pasta raiz (se ainda não existe) com chave e senha de administrador sorteadas.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const raiz = path.resolve(__dirname, "..");
const alvo = path.join(raiz, ".env");
if (fs.existsSync(alvo)) { console.log("O arquivo .env já existe: não foi alterado."); process.exit(0); }
const senha = crypto.randomBytes(9).toString("base64url") + "!7";
let t = fs.readFileSync(path.join(raiz, ".env.example"), "utf8");
t = t.replace("AUTH_SECRET=sera-sorteada-pelo-instalador", "AUTH_SECRET=" + crypto.randomBytes(48).toString("hex"))
     .replace("INITIAL_ADMIN_PASSWORD=sera-sorteada-pelo-instalador", "INITIAL_ADMIN_PASSWORD=" + senha);
fs.writeFileSync(alvo, t);
console.log("\n  Criei o arquivo .env.\n  Usuário do primeiro acesso: adm\n  Senha do primeiro acesso:   " + senha + "\n  (anote; está também dentro do .env)\n");
console.log("  FALTA: abrir o .env e conferir a linha DATABASE_URL (conexão com o PostgreSQL).\n");
