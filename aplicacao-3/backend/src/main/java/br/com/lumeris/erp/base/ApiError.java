package br.com.lumeris.erp.base;

/** Erro mostrado na tela com o código HTTP (server.ApiError do Financeiro). */
public class ApiError extends RuntimeException {
    public final int status;

    public ApiError(String msg) {
        this(msg, 400);
    }

    public ApiError(String msg, int status) {
        super(msg);
        this.status = status;
    }

    /** Número (id ou código) que vem no endereço; texto no lugar do número é endereço inexistente (404). */
    public static long idDaRota(String parte, String msg) {
        try {
            return Long.parseLong(parte.strip());
        } catch (RuntimeException e) {
            throw new ApiError(msg, 404);
        }
    }

    public static long idDaRota(String parte) {
        return idDaRota(parte, "Rota não encontrada.");
    }
}
