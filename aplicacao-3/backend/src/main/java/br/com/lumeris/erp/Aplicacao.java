package br.com.lumeris.erp;

import br.com.lumeris.erp.base.Db;
import javax.sql.DataSource;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.EnableScheduling;

/** Lumeris ERP (Aplicação 3): Java + React + PostgreSQL. */
@SpringBootApplication
@EnableScheduling
public class Aplicacao {
    private final DataSource dataSource;

    public Aplicacao(DataSource dataSource) {
        this.dataSource = dataSource;
        Db.ligar(dataSource);
        br.com.lumeris.erp.vendas.BlocoVendas.ligar();
        br.com.lumeris.erp.fin.BlocoFinanceiro.ligar();
        br.com.lumeris.erp.pessoas.BlocoPessoas.ligar();
        br.com.lumeris.erp.banco.BlocoBanco.ligar();
        br.com.lumeris.erp.relatorios.BlocoRelatorios.ligar();
        br.com.lumeris.erp.estoque.BlocoEstoque.ligar();
        br.com.lumeris.erp.fiscal.BlocoFiscal.ligar();
        Juncao.ligar();
    }

    public static void main(String[] args) {
        SpringApplication.run(Aplicacao.class, args);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void pronto() {
        Db.ligar(dataSource);
    }
}
