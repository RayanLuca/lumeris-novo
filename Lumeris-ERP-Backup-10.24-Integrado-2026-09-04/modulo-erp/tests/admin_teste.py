"""Login do administrador para os testes que falam com o servidor: desde 27/11/2026 o computador principal também pede
login (usuário, senha e código do celular). Grava um administrador de teste direto no banco temporário e abre uma sessão."""
from lumeris import acesso, acesso_usuarios as au, db, segredo, totp

SENHA = "SenhaAdmin#2026"


def cookie_admin(con, usuario="admin.teste"):
    """Devolve ("lumeris_sessao=<token>", segredo do app) de um administrador recém-criado no banco de teste."""
    au.tabela(con)
    seg = totp.novo_segredo()
    with db.WRITE_LOCK:
        con.execute("DELETE FROM acesso_usuarios WHERE tipo='admin'")
        uid = con.execute("INSERT INTO acesso_usuarios (usuario, nome, tipo, abas, senha_hash, trocar_senha, criado, atualizado, "
                          "totp_cifrado) VALUES (?, 'Admin Teste', 'admin', '[]', ?, 0, '2026-11-27', '2026-11-27', ?)",
                          (usuario, acesso._hash(SENHA), segredo.proteger(seg))).lastrowid
        con.commit()
    token = au._abrir_sessao(con, au.obter(con, uid), "127.0.0.1")
    return f"{acesso.COOKIE}={token}", seg
