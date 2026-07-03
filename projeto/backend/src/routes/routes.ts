import express from "express";
import {
  authController,
  setorRepo,
  estoqueService,
  produtoController,
  loteController,
  pedidoController,
  rascunhoController,
  usuarioController,
  dashboardController,
} from "../di/container.js";
import { autenticar, exigir, autenticarServico } from "../auth/middleware.js";
import {
  podeVerSetor,
  podeEditarEstoque,
  podeCriarPedido,
  podeProcessarPedidos,
} from "../auth/rbac.js";
import type { FiltrosCatalogo } from "../services/EstoqueService.js";
import type { StatusProduto } from "../domain/estoque.js";

const router = express.Router();

// Healthcheck simples — usado pelo start-all.sh e para diagnóstico rápido.
router.get("/health", (_req, res) => res.status(200).json({ ok: true }));

// Middleware de autenticação (verifica o JWT em toda rota protegida — RNF03.7).
const auth = autenticar(setorRepo);

// Helper: extrai filtros de catálogo dos query params (US-EP02-03).
function filtrosDaQuery(q: express.Request["query"]): FiltrosCatalogo {
  const f: FiltrosCatalogo = {};
  if (typeof q.texto === "string") f.texto = q.texto;
  if (typeof q.categoria === "string") f.categoria = q.categoria;
  if (typeof q.status === "string") f.status = q.status as StatusProduto;
  if (q.somenteComEstoque === "true") f.somenteComEstoque = true;
  if (q.somenteSemEstoque === "true") f.somenteSemEstoque = true;
  return f;
}

// Autenticação (EP01)
router.post("/login", (req, res) => authController.login(req, res));
router.post("/logout", (req, res) => authController.logout(req, res));
router.get("/eu", auth, (req, res) => authController.eu(req, res));
router.post("/usuarios", auth, (req, res) => authController.provisionar(req, res));
router.get(
  "/usuarios",
  auth,
  exigir((id) => id.perfil === "gestor"),
  (req, res) => usuarioController.listar(req, res),
);

router.patch(
  "/usuarios/:id/desativar",
  auth,
  exigir((id) => id.perfil === "gestor"),
  (req, res) => usuarioController.desativar(req, res),
);

router.patch(
  "/usuarios/:id/resetar-senha",
  auth,
  exigir((id) => id.perfil === "gestor"),
  (req, res) => usuarioController.resetarSenha(req, res),
);
router.patch("/eu/senha", auth, authController.mudarSenha.bind(authController));

// Setores

// Lista os setores (HO/CEO...). Autenticada: qualquer usuário logado pode listar
// — o front precisa para escolher origem/destino ao criar pedido (EP04). Não
// expõe dado sensível (só nome/tipo/email do setor); sem filtro por escopo.
router.get("/setores", auth, async (_req, res) => {
  const setores = await setorRepo.listar();
  return res.status(200).json({ setores });
});
router.get(
  "/setores/:setorId/segregados",
  auth,
  exigir((id, req) => id.perfil === "gestor" || id.perfil === "almoxarife"),
  (req, res) => loteController.listarSegregadosPorSetor(req, res)
);

// Catálogo / Estoque (EP02)

// US-EP02-01 + EP02-03 — catálogo agregado (almoxarife/gestor HO veem detalhe).
router.get(
  "/setores/:setorId/estoque",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.params.setorId))),
  async (req, res) => {
    const setorId = Number(req.params.setorId);
    const estoque = await estoqueService.estoqueDoSetor(setorId, filtrosDaQuery(req.query));
    return res.status(200).json({ estoque });
  },
);

// CEO-250 (US-EP05) — listas de alerta "vencendo / crítico" do setor.
// Mesmo escopo do estoque (RN12): HO global; demais só o próprio setor.
router.get(
  "/setores/:setorId/alertas",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.params.setorId))),
  async (req, res) => {
    const setorId = Number(req.params.setorId);
    const alertas = await estoqueService.alertas(setorId);
    return res.status(200).json({ alertas });
  },
);

// US-EP02-07 — catálogo do solicitante (agregado, SEM lote — RN12).
router.get(
  "/setores/:setorId/catalogo",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.params.setorId))),
  async (req, res) => {
    const setorId = Number(req.params.setorId);
    const catalogo = await estoqueService.catalogoParaSolicitante(
      setorId,
      filtrosDaQuery(req.query),
    );
    return res.status(200).json({ catalogo });
  },
);

// US-EP02-04 — cadastrar produto (só quem edita estoque do HO).
router.post(
  "/produtos",
  auth,
  exigir((id) => podeEditarEstoque(id, id.setorId) && id.setorTipo === "almoxarifado"),
  (req, res) => produtoController.cadastrar(req, res),
);

// US-EP02-06 — editar / remover produto.
router.patch(
  "/produtos/:id",
  auth,
  exigir((id) => id.setorTipo === "almoxarifado" && podeEditarEstoque(id, id.setorId)),
  (req, res) => produtoController.editar(req, res),
);
router.delete(
  "/produtos/:id",
  auth,
  exigir((id) => id.setorTipo === "almoxarifado" && podeEditarEstoque(id, id.setorId)),
  (req, res) => produtoController.remover(req, res),
);

// US-EP02-02 — lotes de um produto (não exibidos a solicitante).
router.get(
  "/produtos/:id/lotes",
  auth,
  exigir((id, req) => {
    const setorId = Number(req.query.setorId ?? id.setorId);
    // solicitante não vê lote (RN12); demais conforme escopo de setor.
    if (id.perfil === "solicitante") return false;
    return podeVerSetor(id, setorId);
  }),
  (req, res) => loteController.listarPorProduto(req, res),
);

// US-EP02-05 — entrada de lote (recebimento) — almoxarife/gestor HO.
// Recebimento de fornecedor é exclusivo do almoxarifado (HO); lotes-CEO só
// nascem via expedição (RN19), nunca por este endpoint.
router.post(
  "/produtos/:id/lotes",
  auth,
  exigir((id, req) => {
    const setorId = Number(req.body?.setorId ?? id.setorId);
    return id.setorTipo === "almoxarifado" && podeEditarEstoque(id, setorId);
  }),
  (req, res) => loteController.registrarEntrada(req, res),
);

// US-EP03-04 (CEO-239) — Ajuste absoluto de inventário (Recontagem física)
router.patch(
  "/lotes/:loteId/ajuste",
  auth,
  exigir((id) => id.perfil === "gestor" || id.perfil === "almoxarife"),
  (req, res) => loteController.ajustar(req, res),
);

// US-EP03-03 (CEO-238) — Registro de consumo clínico (Abatimento de saldo)
router.post(
  "/lotes/:loteId/consumo",
  auth,
  exigir((id) => id.perfil === "gestor" || id.perfil === "almoxarife"),
  (req, res) => loteController.consumir(req, res),
);

// Pedidos (EP03 expedição / EP04-01 criação)

// EP04-01 — criar pedido (solicitante/gestor do setor de origem — RN12).
router.post(
  "/pedidos",
  auth,
  exigir((id, req) => podeCriarPedido(id, Number(req.body?.setorOrigemId ?? id.setorId))),
  (req, res) => pedidoController.criar(req, res),
);

// CEO-251 — fila de pedidos pendentes do almoxarife (todos os setores, FIFO).
// RN11: só almoxarife/gestor HO processa pedidos. Declarada ANTES de
// "/pedidos/:id" para não ser capturada como id="pendentes".
router.get(
  "/pedidos/pendentes",
  auth,
  exigir((id) => podeProcessarPedidos(id)),
  (req, res) => pedidoController.filaPendentes(req, res),
);

// Detalhe de um pedido (escopo de setor verificado no controller pelos dados do pedido).
router.get("/pedidos/:id", auth, (req, res) => pedidoController.detalhar(req, res));

// Pedidos de um setor (origem ou destino) — RN12.
router.get(
  "/setores/:setorId/pedidos",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.params.setorId))),
  (req, res) => pedidoController.listarPorSetor(req, res),
);

// EP03 — expedir um item do pedido (almoxarife/gestor HO — RN11/RN19).
router.post(
  "/pedidos/:id/itens/:itemId/expedir",
  auth,
  exigir((id) => podeProcessarPedidos(id)),
  (req, res) => pedidoController.expedir(req, res),
);

// Agente de Email da Dispensação (EP08 / ADR-0004)
// POST /rascunhos — admissão de solicitações por email. Auth de SERVIÇO
// (Bearer AGENTE_TOKEN), não JWT: o agente é um worker, não um usuário logado.
// Idempotente (ON CONFLICT por messageId). NÃO aplica RN10 (rascunho ≠ pedido).
const authServico = autenticarServico();
router.post("/rascunhos", authServico, (req, res) => rascunhoController.receber(req, res));

// Triagem (CEO-276) — human-in-the-loop. Auth de USUÁRIO (JWT) + RBAC: só quem
// processa pedidos (almoxarife/gestor HO — RN11) vê e decide a fila.
router.get(
  "/rascunhos",
  auth,
  exigir((id) => podeProcessarPedidos(id)),
  (req, res) => rascunhoController.listar(req, res),
);
// Promove o rascunho a pedido oficial (em transação; status derivado — RN10).
router.post(
  "/rascunhos/:id/aprovar",
  auth,
  exigir((id) => podeProcessarPedidos(id)),
  (req, res) => rascunhoController.aprovar(req, res),
);
// Descarta o rascunho (spam/duplicado/não-pedido) — não cria pedido.
router.post(
  "/rascunhos/:id/descartar",
  auth,
  exigir((id) => podeProcessarPedidos(id)),
  (req, res) => rascunhoController.descartar(req, res),
);

// US-EP07-01 — Segregação de lote por vencimento ou descarte
router.post(
  "/lotes/:loteId/segregar",
  auth,
  exigir((id) => id.perfil === "gestor" || id.perfil === "almoxarife"),
  (req, res) => loteController.segregarLote(req, res)
);

// EP04-08 (CEO-247) — Listagem geral de pedidos baseada no escopo do usuário.
router.get(
  "/pedidos",
  auth,
  (req, res) => pedidoController.listar(req, res)
);

// Dashboard (EP05)

// CEO-248 — KPIs do dashboard escopados por setor (RN12).
router.get(
  "/dashboard",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.query.setorId ?? id.setorId))),
  (req, res) => dashboardController.kpis(req, res),
);

// US-EP05-02 — Consumo mensal por setor para gráficos do dashboard.
router.get(
  "/dashboard/consumo-mensal",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.query.setorId ?? id.setorId))),
  (req, res) => dashboardController.consumoMensalSetor(req, res),
);

// US-EP05 — Últimas movimentações: log filtrável por tipo (entrada, saída, ajuste, consumo, segregação).
router.get(
  "/dashboard/movimentacoes",
  auth,
  exigir((id, req) => podeVerSetor(id, Number(req.query.setorId ?? id.setorId))),
  (req, res) => dashboardController.ultimasMovimentacoes(req, res),
);

export { router };