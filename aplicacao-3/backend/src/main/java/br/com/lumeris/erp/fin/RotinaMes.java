package br.com.lumeris.erp.fin;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import java.util.logging.Level;
import java.util.logging.Logger;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** server.start_mes_thread: virada do mês sem depender de alguém abrir uma tela (logo ao subir e a cada 10 minutos). */
@Component
public class RotinaMes {
    private static final Logger LOG = Logger.getLogger(RotinaMes.class.getName());

    @Scheduled(initialDelay = 15_000, fixedDelay = 600_000)
    public void rodar() {
        try (Conexao con = Db.connect()) {
            ModeloMes.garantirMesAtual(con);
        } catch (RuntimeException e) {
            LOG.log(Level.WARNING, "rotina do mês", e);
        }
    }
}
