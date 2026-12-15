package br.com.lumeris.erp.web;

/** Resposta que é um arquivo para baixar (bytes, content-type, nome): a tupla (data, ctype, fname) do Financeiro. */
public record Arquivo(byte[] dados, String tipo, String nome) {
    public static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
}
