import React from 'react';
import './FinanceiroCompleto.css';

export default function FinanceiroCompletoPage() {
  return (
    <section className="view financeiro-completo-view" id="financeirointegrado">
      <iframe
        className="financeiro-completo-frame"
        src="http://localhost:8765/"
        title="Lumeris Financeiro completo"
        loading="lazy"
      />
    </section>
  );
}
