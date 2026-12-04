import { MarkdownView, Workspace } from 'obsidian';

// Cada "página" é uma tela de colunas com a altura exata do painel. Este
// módulo mede o painel, informa ao CSS a altura e a largura com que as colunas
// são montadas, completa o fim da nota para a última página ficar inteira,
// numera as páginas, faz a rolagem andar de página em página e lembra a
// página de cada arquivo.
//
// Redimensionar: a largura e a altura usadas pelo CSS ficam fixas em px. Quando
// o painel muda de tamanho, o layout antigo continua na tela, sem ser refeito
// a cada quadro; só quando o tamanho para de mudar o plugin aplica as medidas
// novas, e a nota é remontada uma vez, voltando ao mesmo trecho do texto.

/** Onde o leitor parou num arquivo. */
export interface Posicao {
	// índice da página, começando em 0
	pagina: number;
	// linha do arquivo no começo da página, para achar o mesmo trecho quando o
	// layout muda (outro tamanho de janela, outra quantidade de colunas)
	linha?: number;
	// layout em que `pagina` foi medida
	layout?: string;
}

export interface Armazem {
	ler(caminho: string): Posicao | undefined;
	gravar(caminho: string, posicao: Posicao): void;
	// a página ou o total de páginas de algum painel mudou
	aoMudarPagina(): void;
}

// a roda (ou trackpad) precisa ficar parada esse tempo para virar outra página
const PAUSA_RODA_MS = 150;
// quanto rolar, em px, para virar a página
const LIMIAR_RODA = 40;
const LIMIAR_TOQUE = 40;
// tolerância para arredondamentos de subpixel no scrollTop
const FOLGA = 2;
// uma rolagem que termina até esse tempo depois de uma tecla veio do teclado
const JANELA_TECLA_MS = 1000;
// o painel precisa ficar esse tempo sem mudar de tamanho para a nota ser remontada
const ESPERA_REDIMENSIONAR_MS = 300;
// depois de abrir um arquivo (ou remontar a nota), a posição salva tem
// prioridade sobre rolagens que não vieram do leitor, como a restauração de
// rolagem do próprio Obsidian e a renderização progressiva da nota
const JANELA_RESTAURAR_MS = 1500;
const ESPERA_SALVAR_MS = 500;

interface Secao {
	el: HTMLElement;
	linha: number;
}

interface Estado {
	view: MarkdownView;
	rolagem: HTMLElement;
	sizer: HTMLElement;
	numeros: HTMLElement | null;
	// total e altura com que os números foram desenhados
	numerosDe: string;
	observador: ResizeObserver;
	remover: () => void;
	// medidas aplicadas ao CSS, em px; 0 enquanto não medido
	altura: number;
	largura: number;
	// último tamanho observado do painel
	medidaL: number;
	medidaA: number;
	esperaMedidas: number | null;
	esperaSalvar: number | null;
	// espaço acrescentado ao fim da nota, em px
	fim: number;
	total: number;
	pagina: number;
	arquivo: string | null;
	pendente: Posicao | null;
	pendenteAte: number;
	acumulado: number;
	ultimaRoda: number;
	virou: boolean;
	toqueY: number | null;
}

function rolagemDe(view: MarkdownView): HTMLElement | null {
	return view.containerEl.querySelector<HTMLElement>('.markdown-reading-view > .markdown-preview-view');
}

function editavel(alvo: EventTarget | null): boolean {
	return alvo instanceof HTMLElement
		&& (alvo.isContentEditable || alvo.closest('input, textarea, select') !== null);
}

// As seções do renderizador (um bloco do markdown cada, com a linha em que
// começa) são API interna do Obsidian; sem elas, a posição fica só pela página.
function secoesDe(view: MarkdownView): Secao[] {
	const secoes = (view.previewMode as unknown as { renderer?: { sections?: unknown } }).renderer?.sections;
	if (!Array.isArray(secoes)) return [];
	const resultado: Secao[] = [];
	for (const s of secoes as { el?: unknown; start?: { line?: unknown } }[]) {
		const linha = s?.start?.line;
		if (s?.el instanceof HTMLElement && typeof linha === 'number') resultado.push({ el: s.el, linha });
	}
	return resultado;
}

export class Paginador {
	// trava a rolagem nas páginas (roda, toque, barra de rolagem, setas)
	travar = true;
	// descreve as configurações que mudam o layout (colunas, espaço, margem)
	estilo = '';
	private estados = new Map<HTMLElement, Estado>();
	private ultimaTecla = -Infinity;

	constructor(private armazem: Armazem) {}

	sincronizar(workspace: Workspace): void {
		for (const [rolagem, est] of this.estados) {
			if (!rolagem.isConnected || !est.sizer.isConnected) this.desanexar(est);
		}
		for (const leaf of workspace.getLeavesOfType('markdown')) {
			if (!(leaf.view instanceof MarkdownView)) continue;
			const rolagem = rolagemDe(leaf.view);
			if (!rolagem) continue;
			const est = this.estados.get(rolagem) ?? this.anexar(leaf.view, rolagem);
			if (!est) continue;
			est.view = leaf.view;
			this.conferirArquivo(est);
			this.recalcular(est);
		}
	}

	desligar(): void {
		for (const est of this.estados.values()) this.desanexar(est);
	}

	// chamar antes de mudar as configurações de layout: guarda o trecho que
	// está na tela de cada painel para voltar a ele depois da mudança
	guardarPosicoes(): void {
		for (const est of this.estados.values()) {
			if (est.altura) this.marcarPendente(est, this.posicaoAtual(est));
		}
	}

	renomear(antigo: string, novo: string): void {
		for (const est of this.estados.values()) {
			if (est.arquivo === antigo) est.arquivo = novo;
		}
	}

	/** Página atual (a partir de 1) e total de páginas do painel ativo. */
	info(workspace: Workspace): { pagina: number; total: number } | null {
		const est = this.estadoAtivo(workspace);
		if (!est?.altura) return null;
		return { pagina: est.pagina + 1, total: est.total };
	}

	/** Vai para a página `numero` (a partir de 1) do painel ativo. */
	irParaNumero(workspace: Workspace, numero: number): boolean {
		const est = this.estadoAtivo(workspace);
		if (!est?.altura) return false;
		est.pendente = null;
		this.irPara(est, numero - 1);
		return true;
	}

	// chamado na fase de captura para toda tecla, inclusive as que outro
	// plugin (como o Vimium+) intercepta antes de teclado() ser chamado
	notarTecla(e: KeyboardEvent): void {
		if (!editavel(e.target)) this.ultimaTecla = performance.now();
	}

	// j/k sempre; setas, PageUp/PageDown e espaço só com a trava ligada,
	// porque sem ela a rolagem nativa delas já funciona
	teclado(e: KeyboardEvent, workspace: Workspace): void {
		if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || editavel(e.target)) return;
		if (document.querySelector('.modal-container')) return;

		let delta = 0;
		if (e.key === 'j') delta = 1;
		else if (e.key === 'k') delta = -1;
		else if (this.travar) {
			if (e.key === 'ArrowDown' || e.key === 'PageDown') delta = 1;
			else if (e.key === 'ArrowUp' || e.key === 'PageUp') delta = -1;
			else if (e.key === ' ') delta = e.shiftKey ? -1 : 1;
		}
		if (!delta) return;

		const est = this.estadoAtivo(workspace);
		if (!est?.altura) return;
		e.preventDefault();
		this.mover(est, delta);
	}

	private estadoAtivo(workspace: Workspace): Estado | null {
		const view = workspace.getActiveViewOfType(MarkdownView);
		if (!view || view.getMode() !== 'preview') return null;
		const rolagem = rolagemDe(view);
		return (rolagem && this.estados.get(rolagem)) ?? null;
	}

	private anexar(view: MarkdownView, rolagem: HTMLElement): Estado | null {
		const sizer = rolagem.querySelector<HTMLElement>(':scope > .markdown-preview-sizer');
		if (!sizer) return null;

		const est: Estado = {
			view, rolagem, sizer,
			numeros: null, numerosDe: '',
			observador: new ResizeObserver(() => this.aoRedimensionar(est)),
			remover: () => {},
			altura: 0, largura: 0, medidaL: 0, medidaA: 0,
			esperaMedidas: null, esperaSalvar: null,
			fim: 0, total: 1, pagina: 0,
			arquivo: null, pendente: null, pendenteAte: 0,
			acumulado: 0, ultimaRoda: 0, virou: false, toqueY: null,
		};

		const aoRodar = (e: WheelEvent) => this.aoRodar(est, e);
		const aoTocar = (e: TouchEvent) => { est.toqueY = e.touches[0]?.clientY ?? null; };
		const aoArrastar = (e: TouchEvent) => { if (this.travar && est.toqueY !== null) e.preventDefault(); };
		const aoSoltar = (e: TouchEvent) => this.aoSoltar(est, e);
		const aoParar = () => this.alinhar(est);

		rolagem.addEventListener('wheel', aoRodar, { passive: false });
		rolagem.addEventListener('touchstart', aoTocar, { passive: true });
		rolagem.addEventListener('touchmove', aoArrastar, { passive: false });
		rolagem.addEventListener('touchend', aoSoltar);
		rolagem.addEventListener('scrollend', aoParar);
		est.remover = () => {
			rolagem.removeEventListener('wheel', aoRodar);
			rolagem.removeEventListener('touchstart', aoTocar);
			rolagem.removeEventListener('touchmove', aoArrastar);
			rolagem.removeEventListener('touchend', aoSoltar);
			rolagem.removeEventListener('scrollend', aoParar);
		};

		// border-box: as mudanças de padding feitas aqui não disparam o observador
		est.observador.observe(rolagem, { box: 'border-box' });
		est.observador.observe(sizer);
		this.estados.set(rolagem, est);
		this.conferirArquivo(est);
		this.aplicarMedidas(est);
		return est;
	}

	private desanexar(est: Estado): void {
		est.observador.disconnect();
		est.remover();
		if (est.esperaMedidas !== null) window.clearTimeout(est.esperaMedidas);
		if (est.esperaSalvar !== null) {
			window.clearTimeout(est.esperaSalvar);
			this.salvar(est);
		}
		est.numeros?.remove();
		est.rolagem.setCssProps({
			'--colunas-fixas-pagina': '',
			'--colunas-fixas-largura': '',
			'--colunas-fixas-fim': '',
		});
		this.estados.delete(est.rolagem);
	}

	// o painel pode trocar de arquivo sem ser recriado
	private conferirArquivo(est: Estado): void {
		const caminho = est.view.file?.path ?? null;
		if (caminho === est.arquivo) return;
		if (est.esperaSalvar !== null) {
			window.clearTimeout(est.esperaSalvar);
			this.salvar(est);
		}
		est.arquivo = caminho;
		est.pagina = 0;
		this.marcarPendente(est, (caminho && this.armazem.ler(caminho)) || { pagina: 0 });
	}

	private marcarPendente(est: Estado, posicao: Posicao): void {
		est.pendente = posicao;
		est.pendenteAte = performance.now() + JANELA_RESTAURAR_MS;
	}

	private restaurando(est: Estado): est is Estado & { pendente: Posicao } {
		if (est.pendente && performance.now() < est.pendenteAte) return true;
		est.pendente = null;
		return false;
	}

	private aoRedimensionar(est: Estado): void {
		const largura = est.rolagem.offsetWidth;
		const altura = est.rolagem.offsetHeight;
		// painel escondido (por exemplo, nota no modo de edição)
		if (!largura || !altura) return;

		if (largura !== est.medidaL || altura !== est.medidaA) {
			est.medidaL = largura;
			est.medidaA = altura;
			if (!est.altura) {
				this.aplicarMedidas(est);
				return;
			}
			if (est.esperaMedidas !== null) window.clearTimeout(est.esperaMedidas);
			est.esperaMedidas = window.setTimeout(() => this.aplicarMedidas(est), ESPERA_REDIMENSIONAR_MS);
			return;
		}
		// o conteúdo mudou (renderização, imagens carregando)
		this.recalcular(est);
	}

	private aplicarMedidas(est: Estado): void {
		est.esperaMedidas = null;
		const { rolagem } = est;
		const altura = rolagem.clientHeight;
		if (!altura) return;
		const estilo = getComputedStyle(rolagem);
		const largura = rolagem.clientWidth - parseFloat(estilo.paddingLeft) - parseFloat(estilo.paddingRight);
		est.medidaL = rolagem.offsetWidth;
		est.medidaA = rolagem.offsetHeight;

		if (altura !== est.altura || largura !== est.largura) {
			// guarda o trecho na tela ainda no layout antigo
			if (est.altura && !this.restaurando(est)) this.marcarPendente(est, this.posicaoAtual(est));
			est.altura = altura;
			est.largura = largura;
			rolagem.setCssProps({
				'--colunas-fixas-pagina': `${altura}px`,
				'--colunas-fixas-largura': `${largura}px`,
			});
		}
		this.recalcular(est);
	}

	private recalcular(est: Estado): void {
		const altura = est.altura;
		if (!altura) return;

		// completa o fim para a altura total ser um número inteiro de páginas
		const semFim = est.rolagem.scrollHeight - est.fim;
		const total = Math.max(1, Math.ceil(semFim / altura - 0.01));
		const fim = Math.max(0, total * altura - semFim);
		if (fim !== est.fim) {
			est.fim = fim;
			est.rolagem.setCssProps({ '--colunas-fixas-fim': `${fim}px` });
		}
		const mudouTotal = total !== est.total;
		est.total = total;
		this.desenharNumeros(est);

		if (this.restaurando(est)) {
			// enquanto a nota ainda está sendo desenhada, a página do trecho muda
			est.pendenteAte = Math.max(est.pendenteAte, performance.now() + 500);
			this.irPara(est, this.paginaDe(est, est.pendente));
		} else if (this.travar) {
			this.irPara(est, est.pagina);
		}
		if (mudouTotal) this.armazem.aoMudarPagina();
	}

	private desenharNumeros(est: Estado): void {
		const chave = `${est.total}x${est.altura}`;
		if (est.numeros?.isConnected && est.numerosDe === chave) return;
		est.numeros?.remove();
		const numeros = est.numeros = est.rolagem.createDiv({ cls: 'colunas-fixas-numeros', attr: { 'aria-hidden': 'true' } });
		est.numerosDe = chave;
		for (let i = 0; i < est.total; i++) {
			numeros.createDiv({ cls: 'colunas-fixas-numero', text: String(i + 1) })
				.setCssProps({ '--colunas-fixas-topo': `${(i + 1) * est.altura}px` });
		}
	}

	private irPara(est: Estado, pagina: number): void {
		const anterior = est.pagina;
		est.pagina = Math.min(Math.max(pagina, 0), est.total - 1);
		const topo = est.pagina * est.altura;
		if (Math.abs(est.rolagem.scrollTop - topo) > FOLGA / 2) {
			est.rolagem.scrollTo({ top: topo, behavior: 'instant' });
		}
		if (est.pagina !== anterior) {
			this.armazem.aoMudarPagina();
			if (!this.restaurando(est)) this.agendarSalvar(est);
		}
	}

	private mover(est: Estado, delta: number): void {
		est.pendente = null;
		this.irPara(est, this.paginaVisivel(est) + delta);
	}

	// página em que está o topo da tela; arredonda para baixo para que um link
	// que rolou até o fim de uma página continue mostrando essa página
	private paginaVisivel(est: Estado): number {
		return Math.floor((est.rolagem.scrollTop + FOLGA) / est.altura);
	}

	// depois de qualquer rolagem que não veio daqui (barra de rolagem, links,
	// busca, atalhos de outros plugins), encaixa na página visível
	private alinhar(est: Estado): void {
		const altura = est.altura;
		if (!altura) return;
		if (this.restaurando(est)) {
			this.irPara(est, this.paginaDe(est, est.pendente));
			return;
		}
		const visivel = this.paginaVisivel(est);
		// uma tecla que rolou só um pouco para baixo (o j do Vimium+, por
		// exemplo) voltaria para a mesma página; trata como "próxima página".
		// Para cima não precisa: sair do topo já cai na página anterior.
		const porTecla = performance.now() - this.ultimaTecla < JANELA_TECLA_MS;
		const desceu = est.rolagem.scrollTop > est.pagina * altura + FOLGA;
		const pagina = this.travar && porTecla && desceu && visivel === est.pagina ? visivel + 1 : visivel;
		if (this.travar) {
			this.irPara(est, pagina);
		} else if (pagina !== est.pagina) {
			est.pagina = Math.min(pagina, est.total - 1);
			this.armazem.aoMudarPagina();
			this.agendarSalvar(est);
		}
	}

	private layout(est: Estado): string {
		return `${est.altura}x${est.largura}|${this.estilo}`;
	}

	private posicaoAtual(est: Estado): Posicao {
		return { pagina: est.pagina, linha: this.linhaDaPagina(est, est.pagina), layout: this.layout(est) };
	}

	private paginaDe(est: Estado, posicao: Posicao): number {
		if (posicao.layout === this.layout(est) || posicao.linha === undefined) return posicao.pagina;
		return this.paginaDaLinha(est, posicao.linha) ?? posicao.pagina;
	}

	// distância, em px, entre o topo do conteúdo rolável e o topo do retângulo
	private topoNoConteudo(est: Estado, r: DOMRect): number {
		return r.top - est.rolagem.getBoundingClientRect().top + est.rolagem.scrollTop;
	}

	// linha da primeira seção que começa na página; se a página inteira está
	// dentro de uma seção longa, a linha dessa seção
	private linhaDaPagina(est: Estado, pagina: number): number | undefined {
		const topo = pagina * est.altura;
		let anterior: number | undefined;
		for (const s of secoesDe(est.view)) {
			const r = s.el.getClientRects()[0];
			if (!r || (!r.width && !r.height)) continue;
			const y = this.topoNoConteudo(est, r);
			if (y >= topo - FOLGA) return y < topo + est.altura ? s.linha : anterior ?? s.linha;
			anterior = s.linha;
		}
		return anterior;
	}

	private paginaDaLinha(est: Estado, linha: number): number | undefined {
		let alvo: DOMRect | undefined;
		for (const s of secoesDe(est.view)) {
			if (s.linha > linha) break;
			const r = s.el.getClientRects()[0];
			if (r && (r.width || r.height)) alvo = r;
		}
		if (!alvo) return undefined;
		return Math.floor((this.topoNoConteudo(est, alvo) + FOLGA) / est.altura);
	}

	private agendarSalvar(est: Estado): void {
		if (est.esperaSalvar !== null) window.clearTimeout(est.esperaSalvar);
		est.esperaSalvar = window.setTimeout(() => this.salvar(est), ESPERA_SALVAR_MS);
	}

	private salvar(est: Estado): void {
		est.esperaSalvar = null;
		if (est.arquivo && est.altura) this.armazem.gravar(est.arquivo, this.posicaoAtual(est));
	}

	private aoRodar(est: Estado, e: WheelEvent): void {
		if (!this.travar || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
		e.preventDefault();

		// um gesto de trackpad (com inércia) gera dezenas de eventos seguidos;
		// ele vira uma página só, e a próxima exige uma pausa
		const agora = performance.now();
		if (agora - est.ultimaRoda > PAUSA_RODA_MS) {
			est.acumulado = 0;
			est.virou = false;
		}
		est.ultimaRoda = agora;
		if (est.virou || !est.altura) return;

		const escala = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
			: e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? est.altura : 1;
		est.acumulado += e.deltaY * escala;
		if (Math.abs(est.acumulado) >= LIMIAR_RODA) {
			est.virou = true;
			this.mover(est, Math.sign(est.acumulado));
		}
	}

	private aoSoltar(est: Estado, e: TouchEvent): void {
		const inicio = est.toqueY;
		est.toqueY = null;
		const fim = e.changedTouches[0]?.clientY;
		if (!this.travar || !est.altura || inicio === null || fim === undefined) return;
		const dy = inicio - fim;
		if (Math.abs(dy) >= LIMIAR_TOQUE) this.mover(est, Math.sign(dy));
	}
}
