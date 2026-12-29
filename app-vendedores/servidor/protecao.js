"use strict";
// Travas para o app na internet. Tudo na memória: some ao reiniciar e não guarda dado de ninguém.
const JANELA = 15 * 60e3;
/** Conta por chave numa janela de 15 minutos. */
function contador(maximo, janela = JANELA) {
  const m = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of m) if (t >= v.fim) m.delete(k); }, janela).unref();
  return {
    cheio(k) { const v = m.get(k); return !!v && Date.now() < v.fim && v.n >= maximo; },
    soma(k) { const t = Date.now(); let v = m.get(k); if (!v || t >= v.fim) { v = { n: 0, fim: t + janela }; m.set(k, v); } v.n++; },
    zera(k) { m.delete(k); },
  };
}
/** IP de quem acessa. Atrás do servidor web vale o último da lista, que é o que ele mesmo escreveu (os anteriores a pessoa pode inventar). */
function ipDe(req, atras) {
  const lista = atras ? String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean) : [];
  return lista[lista.length - 1] || req.socket.remoteAddress || "sem-ip";
}
module.exports = { contador, ipDe };
