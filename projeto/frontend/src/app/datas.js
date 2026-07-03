// datas.js — formatação de datas-calendário (sem hora) vindas da API.
//
// Campos como validade e dataSegregacao chegam como "YYYY-MM-DD". Passar isso
// em `new Date()` interpreta como meia-noite UTC, e no fuso do Brasil (UTC-3)
// `toLocaleDateString` exibe o DIA ANTERIOR. Datas-calendário são formatadas
// aqui por recorte de texto, sem passar por timezone.
// (Para instantes com hora, use formatarDataHora de app/movimentacoes.js.)

/** Formata "YYYY-MM-DD" (ou ISO com hora) como "DD/MM/YYYY"; "—" se ausente/inválida. */
export function formatarData(data) {
  if (!data) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(data));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(data);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-BR");
}
