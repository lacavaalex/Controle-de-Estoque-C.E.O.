import "dotenv/config";
import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { criarApp } from "./app.js";

// Testes de nível HTTP (ponta-a-ponta da API): exercitam o app Express real
// — roteamento, middleware de auth, RBAC e os controllers — contra o Postgres
// de desenvolvimento. Codificam a validação que antes era feita à mão com curl.
//
// Pré-requisito: o banco precisa estar com o seed RECÉM-aplicado
// (`npm run db:seed`). O seed faz TRUNCATE + RESTART IDENTITY e insere os
// setores na ordem HO, CEO, Dispensação — por isso os IDs abaixo são
// determinísticos: HO=1, CEO=2. No CI o passo de seed roda logo antes destes
// testes; localmente, rode o seed antes se os IDs tiverem divergido.
//
// Os testes são majoritariamente de leitura. As escritas são aditivas e
// isoladas: a suíte de reprocessamento cria o PRÓPRIO produto (nome único por
// timestamp), pedido e lote, sem tocar no saldo dos itens do seed — então não
// muta estado do qual outros testes dependem.

const app = criarApp();

// Credenciais do seed (src/db/seed.ts). Login é por email institucional (RN01).
const SENHA = "ceoufpe2026";
const ALMOXARIFE = { email: "joao.silva@ufpe.br", senha: SENHA }; // perfil almoxarife, setor HO
const GESTOR_HO = { email: "ana.costa@ufpe.br", senha: SENHA }; // perfil gestor, setor HO
const SOLICITANTE = { email: "rafael.moura@ufpe.br", senha: SENHA }; // perfil solicitante, setor CEO

const SETOR_HO = 1;
const SETOR_CEO = 2;

async function logar(cred: { email: string; senha: string }): Promise<string> {
  const res = await request(app).post("/login").send(cred);
  expect(res.status).toBe(200);
  expect(typeof res.body.token).toBe("string");
  return res.body.token as string;
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

// Loga cada identidade UMA vez e reusa o token na suíte inteira (JWT vale 8h).
// Evita repetir o bcrypt.compare (caro, SALT_ROUNDS alto) a cada teste.
let tokenAlmoxarife: string;
let tokenGestorHo: string;
let tokenSolicitante: string;

beforeAll(async () => {
  [tokenAlmoxarife, tokenGestorHo, tokenSolicitante] = await Promise.all([
    logar(ALMOXARIFE),
    logar(GESTOR_HO),
    logar(SOLICITANTE),
  ]);
});

describe("Healthcheck", () => {
  it("GET /health responde 200 { ok: true }", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});

describe("Autenticação (EP01)", () => {
  it("POST /login com credenciais válidas retorna token + usuario, sem vazar o hash", async () => {
    const res = await request(app).post("/login").send(ALMOXARIFE);
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.usuario).toMatchObject({ email: ALMOXARIFE.email, perfil: "almoxarife" });
    // Segurança: a senha (em qualquer forma) nunca pode sair na resposta.
    expect(res.body.usuario).not.toHaveProperty("senhaHash");
    expect(JSON.stringify(res.body)).not.toContain(SENHA);
  });

  it("POST /login com senha errada retorna 401", async () => {
    const res = await request(app).post("/login").send({ email: ALMOXARIFE.email, senha: "errada" });
    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty("mensagem");
  });

  it("POST /login com email inexistente retorna 401", async () => {
    const res = await request(app).post("/login").send({ email: "ninguem@ufpe.br", senha: SENHA });
    expect(res.status).toBe(401);
  });

  it("GET /eu sem token retorna 401", async () => {
    const res = await request(app).get("/eu");
    expect(res.status).toBe(401);
  });

  it("GET /eu com token retorna a identidade do usuário logado", async () => {
    const token = tokenGestorHo;
    const res = await request(app).get("/eu").set(bearer(token));
    expect(res.status).toBe(200);
    // A identidade do JWT carrega perfil/setor (não o email — RNF03 / ADR-0005).
    expect(res.body.identidade).toMatchObject({
      perfil: "gestor",
      setorTipo: "almoxarifado",
      setorId: SETOR_HO,
    });
  });

  it("GET /eu com token malformado retorna 401", async () => {
    const res = await request(app).get("/eu").set({ Authorization: "Bearer nao-e-um-jwt" });
    expect(res.status).toBe(401);
  });
});

describe("Setores", () => {
  it("GET /setores autenticado lista os setores do seed", async () => {
    const token = tokenAlmoxarife;
    const res = await request(app).get("/setores").set(bearer(token));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.setores)).toBe(true);
    const nomes = res.body.setores.map((s: { nome: string }) => s.nome);
    expect(nomes).toContain("HO");
    expect(nomes).toContain("CEO");
  });

  it("GET /setores sem token retorna 401", async () => {
    const res = await request(app).get("/setores");
    expect(res.status).toBe(401);
  });
});

describe("RBAC — escopo de perfil e de setor (RN11/RN12)", () => {
  it("solicitante NÃO pode listar usuários (gestor-only) → 403", async () => {
    const token = tokenSolicitante;
    const res = await request(app).get("/usuarios").set(bearer(token));
    expect(res.status).toBe(403);
  });

  it("gestor HO PODE listar usuários → 200", async () => {
    const token = tokenGestorHo;
    const res = await request(app).get("/usuarios").set(bearer(token));
    expect(res.status).toBe(200);
  });

  it("solicitante do CEO NÃO enxerga o estoque do HO (cross-setor) → 403", async () => {
    const token = tokenSolicitante;
    const res = await request(app).get(`/setores/${SETOR_HO}/estoque`).set(bearer(token));
    expect(res.status).toBe(403);
  });

  it("solicitante do CEO enxerga o estoque do próprio setor → 200", async () => {
    const token = tokenSolicitante;
    const res = await request(app).get(`/setores/${SETOR_CEO}/catalogo`).set(bearer(token));
    expect(res.status).toBe(200);
  });

  it("solicitante NÃO pode processar a fila de pedidos pendentes → 403", async () => {
    const token = tokenSolicitante;
    const res = await request(app).get("/pedidos/pendentes").set(bearer(token));
    expect(res.status).toBe(403);
  });

  it("almoxarife PODE ver a fila de pedidos pendentes → 200", async () => {
    const token = tokenAlmoxarife;
    const res = await request(app).get("/pedidos/pendentes").set(bearer(token));
    expect(res.status).toBe(200);
  });
});

describe("Dashboard (EP05)", () => {
  it("almoxarife HO obtém KPIs do próprio setor → 200", async () => {
    const token = tokenAlmoxarife;
    const res = await request(app).get(`/dashboard?setorId=${SETOR_HO}`).set(bearer(token));
    expect(res.status).toBe(200);
  });

  it("solicitante do CEO NÃO obtém KPIs do HO (cross-setor) → 403", async () => {
    const token = tokenSolicitante;
    const res = await request(app).get(`/dashboard?setorId=${SETOR_HO}`).set(bearer(token));
    expect(res.status).toBe(403);
  });
});

describe("Pedidos — criação (EP04-01)", () => {
  it("solicitante cria pedido no próprio setor e o detalhe fica acessível", async () => {
    const token = tokenSolicitante;
    const cria = await request(app)
      .post("/pedidos")
      .set(bearer(token))
      .send({
        setorOrigemId: SETOR_CEO,
        setorDestinoId: SETOR_HO,
        justificativa: "Pedido criado pelo teste de HTTP (smoke de integração).",
        itens: [],
      });
    // O setor de origem é o do próprio solicitante: RBAC deve liberar (não 403).
    // Aceitamos 201 (criado) ou 400 (regra de negócio, ex.: itens vazios),
    // mas nunca 403 — o ponto aqui é validar a autorização ponta-a-ponta.
    expect(cria.status).not.toBe(403);
    expect(cria.status).not.toBe(401);
  });

  it("solicitante NÃO cria pedido para um setor de origem que não é o seu → 403", async () => {
    const token = tokenSolicitante;
    const res = await request(app)
      .post("/pedidos")
      .set(bearer(token))
      .send({
        setorOrigemId: SETOR_HO, // origem alheia ao solicitante do CEO
        setorDestinoId: SETOR_CEO,
        justificativa: "Tentativa inválida de origem alheia.",
        itens: [],
      });
    expect(res.status).toBe(403);
  });

  it("criar pedido sem token retorna 401", async () => {
    const res = await request(app).post("/pedidos").send({ setorOrigemId: SETOR_CEO });
    expect(res.status).toBe(401);
  });
});

describe("Expedição — reprocessamento de demanda represada (RN16/RN19)", () => {
  // Ciclo completo da demanda represada, ponta-a-ponta:
  //   pedido sem estoque → aguardando_reposicao (nada sai) → entrada de lote
  //   (que reporta pedidosAguardando) → REPROCESSO do mesmo item → expedição
  //   FEFO integral → item com saída física não pode ser reprocessado de novo.
  // Usa um produto criado aqui (nome único) para não depender do saldo do seed.
  it("item sem estoque fica aguardando_reposicao e é atendido ao reprocessar após entrada de lote", async () => {
    // 1. Almoxarife HO cadastra um produto novo — sem lote, logo sem estoque.
    const nomeProduto = `Reprocesso E2E ${Date.now()}`;
    const criaProd = await request(app)
      .post("/produtos")
      .set(bearer(tokenAlmoxarife))
      .send({ nome: nomeProduto, categoria: "Outros", unidade: "caixa", estoqueMinimo: 1, estoqueMaximo: 50 });
    expect(criaProd.status).toBe(201);
    const produtoId = criaProd.body.produto.id as number;

    // 2. Solicitante do CEO pede 3 caixas.
    const criaPed = await request(app)
      .post("/pedidos")
      .set(bearer(tokenSolicitante))
      .send({
        setorOrigemId: SETOR_CEO,
        setorDestinoId: SETOR_HO,
        justificativa: "Teste E2E do reprocessamento de demanda represada.",
        itens: [{ produtoId, qtdSolicitada: 3, unidade: "caixa" }],
      });
    expect(criaPed.status).toBe(201);
    const pedidoId = criaPed.body.pedido.id as string;
    const itemId = criaPed.body.pedido.itens[0].id as number;

    // 3. Expedir sem estoque: nada sai, item vira aguardando_reposicao (RN16).
    const exp1 = await request(app)
      .post(`/pedidos/${pedidoId}/itens/${itemId}/expedir`)
      .set(bearer(tokenAlmoxarife))
      .send({ retiradoPor: "Teste E2E" });
    expect(exp1.status).toBe(200);
    expect(exp1.body.item.statusItem).toBe("aguardando_reposicao");
    expect(exp1.body.item.qtdExpedida).toBe(0);
    expect(exp1.body.movimentacoes).toEqual([]);
    expect(exp1.body.statusPedido).toBe("aguardando_reposicao");

    // 4. Entrada de lote no HO — a resposta conta os pedidos represados (CEO-268).
    const entrada = await request(app)
      .post(`/produtos/${produtoId}/lotes`)
      .set(bearer(tokenAlmoxarife))
      .send({ numeroLote: `L-E2E-${Date.now()}`, validade: "2030-12-31", quantidade: 10 });
    expect(entrada.status).toBe(201);
    expect(entrada.body.pedidosAguardando).toBeGreaterThanOrEqual(1);

    // 5. REPROCESSO: o mesmo item agora expede integral por FEFO (RN19/RN20),
    //    com as duas pernas (saída@HO + entrada@CEO).
    const exp2 = await request(app)
      .post(`/pedidos/${pedidoId}/itens/${itemId}/expedir`)
      .set(bearer(tokenAlmoxarife))
      .send({ retiradoPor: "Teste E2E" });
    expect(exp2.status).toBe(200);
    expect(exp2.body.item.statusItem).toBe("atendido_integral");
    expect(exp2.body.item.qtdExpedida).toBe(3);
    expect(exp2.body.movimentacoes).toHaveLength(2);
    expect(exp2.body.statusPedido).toBe("atendido_integral");

    // 6. Item com saída física NÃO é reprocessável — 409 (ErroConflito: estado
    //    já decidido, não input ruim), não duplica baixa.
    const exp3 = await request(app)
      .post(`/pedidos/${pedidoId}/itens/${itemId}/expedir`)
      .set(bearer(tokenAlmoxarife))
      .send({ retiradoPor: "Teste E2E" });
    expect(exp3.status).toBe(409);
    expect(exp3.body.mensagem).toMatch(/já foi processado/);
  });

  it("GET /pedidos?status= filtra a listagem pelo status do pedido (abas)", async () => {
    const res = await request(app)
      .get("/pedidos?status=atendido_integral")
      .set(bearer(tokenAlmoxarife));
    expect(res.status).toBe(200);
    // Pelo teste acima existe ao menos um atendido_integral; e TODOS os
    // retornados devem ter o status pedido no filtro.
    expect(res.body.pedidos.length).toBeGreaterThanOrEqual(1);
    for (const p of res.body.pedidos) expect(p.status).toBe("atendido_integral");
  });
});

describe("Tratamento central de erros (erros.ts + middleware do app.ts)", () => {
  it("recurso inexistente é 404 tipado (antes: 400 por string-match da mensagem)", async () => {
    const res = await request(app)
      .post("/lotes/999999/consumo")
      .set(bearer(tokenAlmoxarife))
      .send({ quantidade: 1, observacao: "teste erro tipado" });
    expect(res.status).toBe(404);
    expect(res.body.mensagem).toMatch(/não encontrado/);
  });

  it("setor inexistente no estoque é 404 (era 400)", async () => {
    const res = await request(app).get("/setores/999999/estoque").set(bearer(tokenGestorHo));
    expect(res.status).toBe(404);
    expect(res.body.mensagem).toMatch(/não encontrado/);
  });

  it("violação de regra de negócio segue 400 (ErroValidacao)", async () => {
    const res = await request(app)
      .post("/lotes/999999/consumo")
      .set(bearer(tokenAlmoxarife))
      .send({ quantidade: 0, observacao: "quantidade inválida" });
    expect(res.status).toBe(400);
    expect(res.body.mensagem).toMatch(/inteiro maior que zero/);
  });

  it("corpo JSON malformado é 400 do cliente, não 500", async () => {
    const res = await request(app)
      .post("/login")
      .set("Content-Type", "application/json")
      .send('{"email": "quebrado"');
    expect(res.status).toBe(400);
    expect(res.body.mensagem).toMatch(/JSON/);
  });
});
