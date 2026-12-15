package br.com.lumeris.erp.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Páginas do painel (tudo fora de /api): mesmos cabeçalhos de segurança e "no-store" que o Python mandava em
 * server._send. Caminho desconhecido sem extensão volta para o index.html (rotas do painel), como em server._static.
 */
@Component
public class PainelFiltro extends OncePerRequestFilter {

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse resp, FilterChain chain)
            throws ServletException, IOException {
        String uri = req.getRequestURI();
        if (uri.startsWith("/api/")) {
            chain.doFilter(req, resp);
            return;
        }
        resp.setHeader("Cache-Control", "no-store");
        ApiController.CABECALHOS_SEGURANCA.forEach(resp::setHeader);
        String nome = uri.substring(uri.lastIndexOf('/') + 1);
        if (!uri.equals("/") && !nome.contains(".") && "GET".equals(req.getMethod())) {
            req.getRequestDispatcher("/index.html").forward(req, resp);
            return;
        }
        chain.doFilter(req, resp);
    }
}
