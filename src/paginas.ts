import { MarkdownView, Workspace } from 'obsidian';

// Cada "página" é uma tela de colunas com a altura exata do painel. Este
// módulo mede o painel, informa essa altura ao CSS (que monta as colunas a
// partir dela), completa o fim da nota para a última página ficar inteira e
// faz a rolagem andar de página em página.

// a roda (ou trackpad) precisa ficar parada esse tempo para virar outra página
const PAUSA_RODA_MS = 150;
// quanto rolar, em px, para virar a página
const LIMIAR_RODA = 40;
const LIMIAR_TOQUE = 40;
// tolerância para arredondamentos de subpixel no scrollTop
const FOLGA = 2;

interface Estado {
	rolagem: HTMLElement;
	sizer: HTMLElement;
	observador: ResizeObserver;
	remover: () => void;
	// espaço acrescentado ao fim da nota, em px
	fim: number;
	pagina: number;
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

export class Paginador {
	// trava a rolagem nas páginas (roda, toque, barra de rolagem, setas)
	travar = true;
	private estados = new Map<HTMLElement, Estado>();

	sincronizar(workspace: Workspace): void {
		for (const [rolagem, est] of this.estados) {
			if (!rolagem.isConnected || !est.sizer.isConnected) this.desanexar(est);
		}
		for (const leaf of workspace.getLeavesOfType('markdown')) {
			if (!(leaf.view instanceof MarkdownView)) continue;
			const rolagem = rolagemDe(leaf.view);
			if (!rolagem) continue;
			const est = this.estados.get(rolagem);
			if (est) this.atualizar(est);
			else this.anexar(rolagem);
		}
	}

	desligar(): void {
		for (const est of this.estados.values()) this.desanexar(est);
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

		const view = workspace.getActiveViewOfType(MarkdownView);
		if (!view || view.getMode() !== 'preview') return;
		const rolagem = rolagemDe(view);
		const est = rolagem && this.estados.get(rolagem);
		if (!est) return;

		e.preventDefault();
		this.mover(est, delta);
	}

	private anexar(rolagem: HTMLElement): void {
		const sizer = rolagem.querySelector<HTMLElement>(':scope > .markdown-preview-sizer');
		if (!sizer) return;

		const est: Estado = {
			rolagem, sizer,
			observador: new ResizeObserver(() => this.atualizar(est)),
			remover: () => {},
			fim: 0, pagina: 0, acumulado: 0, ultimaRoda: 0, virou: false, toqueY: null,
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

		// border-box: a mudança de padding feita aqui não dispara o observador de novo
		est.observador.observe(rolagem, { box: 'border-box' });
		est.observador.observe(sizer);
		this.estados.set(rolagem, est);
		this.atualizar(est);
	}

	private desanexar(est: Estado): void {
		est.observador.disconnect();
		est.remover();
		est.rolagem.setCssProps({ '--colunas-fixas-pagina': '', '--colunas-fixas-fim': '' });
		this.estados.delete(est.rolagem);
	}

	private altura(est: Estado): number {
		return est.rolagem.clientHeight;
	}

	private total(est: Estado): number {
		return Math.max(1, Math.round(est.rolagem.scrollHeight / this.altura(est)));
	}

	private atualizar(est: Estado): void {
		const altura = this.altura(est);
		// painel escondido (por exemplo, nota no modo de edição)
		if (!altura) return;

		est.rolagem.setCssProps({ '--colunas-fixas-pagina': `${altura}px` });

		// completa o fim para a altura total ser um número inteiro de páginas
		const semFim = est.rolagem.scrollHeight - est.fim;
		const paginas = Math.max(1, Math.ceil(semFim / altura - 0.01));
		const fim = Math.max(0, paginas * altura - semFim);
		if (fim !== est.fim) {
			est.fim = fim;
			est.rolagem.setCssProps({ '--colunas-fixas-fim': `${fim}px` });
		}

		if (this.travar) this.irPara(est, est.pagina);
	}

	private irPara(est: Estado, pagina: number): void {
		est.pagina = Math.min(Math.max(pagina, 0), this.total(est) - 1);
		const topo = est.pagina * this.altura(est);
		if (Math.abs(est.rolagem.scrollTop - topo) > FOLGA / 2) {
			est.rolagem.scrollTo({ top: topo, behavior: 'instant' });
		}
	}

	private mover(est: Estado, delta: number): void {
		this.irPara(est, this.paginaVisivel(est) + delta);
	}

	// página em que está o topo da tela; arredonda para baixo para que um link
	// que rolou até o fim de uma página continue mostrando essa página
	private paginaVisivel(est: Estado): number {
		return Math.floor((est.rolagem.scrollTop + FOLGA) / this.altura(est));
	}

	// depois de qualquer rolagem que não veio daqui (barra de rolagem, links,
	// busca), encaixa na página visível
	private alinhar(est: Estado): void {
		if (this.altura(est)) est.pagina = this.paginaVisivel(est);
		if (this.travar) this.irPara(est, est.pagina);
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
		if (est.virou) return;

		const escala = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
			: e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.altura(est) : 1;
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
		if (!this.travar || inicio === null || fim === undefined) return;
		const dy = inicio - fim;
		if (Math.abs(dy) >= LIMIAR_TOQUE) this.mover(est, Math.sign(dy));
	}
}
