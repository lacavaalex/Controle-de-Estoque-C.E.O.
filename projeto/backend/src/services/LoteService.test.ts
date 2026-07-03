import { describe, it, expect } from "vitest";
import { LoteService } from "./LoteService.js";
import type { DB } from "../db/client.js";

// Testa as VALIDAÇÕES de entrada do LoteService, que rodam antes de qualquer
// I/O. O db aqui é um stub que explode se tocado: se um input inválido chegar
// à transação, o teste falha — foi exatamente o bug do NaN (`Number("abc")`),
// que passava por `quantidade <= 0` porque toda comparação com NaN é false.
const dbQueNaoDeveSerTocado = {
  transaction: () => {
    throw new Error("validação deveria rejeitar antes de abrir transação");
  },
} as unknown as DB;

const service = new LoteService(dbQueNaoDeveSerTocado);

describe("LoteService — validação de quantidades (sem I/O)", () => {
  describe("registrarEntrada", () => {
    const dados = { numeroLote: "L-1", validade: "2027-01-01", responsavelId: 1 };

    it.each([NaN, 0, -1, 1.5, Infinity])("rejeita quantidade inválida (%s)", async (quantidade) => {
      await expect(
        service.registrarEntrada(1, 1, { ...dados, quantidade }),
      ).rejects.toThrow(/inteiro >= 1/);
    });

    it.each([NaN, -1, 0.5])("rejeita qtdDanificada inválida (%s)", async (qtdDanificada) => {
      await expect(
        service.registrarEntrada(1, 1, { ...dados, quantidade: 10, qtdDanificada }),
      ).rejects.toThrow(/inteiro >= 0/);
    });

    it("rejeita qtdDanificada maior que o total recebido", async () => {
      await expect(
        service.registrarEntrada(1, 1, { ...dados, quantidade: 5, qtdDanificada: 6 }),
      ).rejects.toThrow(/maior que o total/);
    });
  });

  describe("ajustarQuantidade", () => {
    it.each([NaN, -1, 2.5])("rejeita nova quantidade inválida (%s)", async (qtd) => {
      await expect(service.ajustarQuantidade(1, qtd, 1, "recontagem")).rejects.toThrow(
        /inteiro >= 0/,
      );
    });

    it("rejeita ajuste sem justificativa", async () => {
      await expect(service.ajustarQuantidade(1, 3, 1, "  ")).rejects.toThrow(/obrigatória/);
    });
  });

  describe("registrarConsumo", () => {
    it.each([NaN, 0, -2, 1.5])("rejeita quantidade de consumo inválida (%s)", async (qtd) => {
      await expect(service.registrarConsumo(1, qtd, 1)).rejects.toThrow(
        /inteiro maior que zero/,
      );
    });
  });

  describe("segregar", () => {
    it("rejeita segregação sem observação", async () => {
      await expect(service.segregar(1, 1, "")).rejects.toThrow(/obrigatória/);
    });
  });
});
