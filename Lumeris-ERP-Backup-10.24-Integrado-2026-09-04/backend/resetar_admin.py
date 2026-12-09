"""RESETAR_ADMIN: esqueceu a senha do administrador, perdeu o celular ou trocou o sistema de computador.

Roda só no próprio computador do sistema (lê o banco direto do disco; não existe pela rede). Zera a senha e o código do
celular do administrador e encerra as sessões dele. Depois, ao abrir o sistema NESTE computador, aparece a tela
"Configurar o administrador" para cadastrar senha e celular de novo. Os outros usuários não mudam. Fica na trilha.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from lumeris import acesso_usuarios, db  # noqa: E402


def main():
    print()
    print("  RESETAR O ADMINISTRADOR DO LUMERIS")
    print("  A senha e o código do celular do administrador serão apagados.")
    print("  Depois, abra o sistema NESTE computador para configurar de novo.")
    print()
    if input('  Para continuar, digite ZERAR e aperte Enter: ').strip().upper() != "ZERAR":
        print("  Nada foi alterado.")
        return 1
    con = db.connect()
    try:
        n = acesso_usuarios.resetar_admin(con)
    finally:
        con.close()
    print()
    print("  Pronto: administrador zerado." if n else "  Não havia administrador cadastrado: basta abrir o sistema neste computador.")
    print("  Se o sistema estiver aberto, não precisa reiniciar: atualize a página neste computador.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
