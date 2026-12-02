/** Uma tarefa por vez para cada contato; contatos diferentes rodam juntos. */
export class FilaPorContato {
  private readonly filas = new Map<string, Promise<void>>();

  constructor(private readonly aoFalhar: (erro: unknown) => void) {}

  adicionar(chave: string, tarefa: () => Promise<void>): void {
    const anterior = this.filas.get(chave) ?? Promise.resolve();
    const atual: Promise<void> = anterior
      .then(tarefa)
      .catch(this.aoFalhar)
      .finally(() => {
        if (this.filas.get(chave) === atual) this.filas.delete(chave);
      });
    this.filas.set(chave, atual);
  }

  async aguardarTudo(): Promise<void> {
    while (this.filas.size > 0) await Promise.all(this.filas.values());
  }
}
