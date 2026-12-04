import { App, debounce, Modal, Notice, Plugin, Setting, TAbstractFile } from 'obsidian';
import { AbaConfiguracoes, Configuracoes, PADRAO } from './configuracoes';
import { Armazem, Paginador, Posicao } from './paginas';
import { renderizarTudo, restaurar } from './renderizador';

// column-height/column-wrap chegaram no Chromium 145; o Electron vem do
// instalador do Obsidian, não do app, então minAppVersion não garante isso.
const CLASSE = 'colunas-fixas';
const CLASSE_SEM_NUMEROS = 'colunas-fixas-sem-numeros';

export default class ColunasFixas extends Plugin implements Armazem {
	configuracoes: Configuracoes = { ...PADRAO };
	private paginador = new Paginador(this);
	private barra: HTMLElement | null = null;
	private salvarDepois = debounce(() => void this.saveData(this.configuracoes), 1000, true);

	async onload() {
		if (!CSS.supports('column-wrap', 'wrap')) {
			new Notice('Colunas fixas: this Obsidian installation does not support CSS column wrapping. Update the Obsidian installer to use this plugin.');
			return;
		}

		const dados = await this.loadData() as Partial<Configuracoes> | null;
		this.configuracoes = { ...PADRAO, ...dados, posicoes: { ...dados?.posicoes } };
		this.addSettingTab(new AbaConfiguracoes(this.app, this));

		this.addCommand({
			id: 'toggle-columns',
			name: 'Toggle columns in reading view',
			callback: () => this.definirAtivo(!this.configuracoes.ativo),
		});
		this.addCommand({
			id: 'go-to-page',
			name: 'Go to page…',
			checkCallback: (verificando) => {
				const info = this.configuracoes.ativo && this.paginador.info(this.app.workspace);
				if (!info) return false;
				if (!verificando) this.perguntarPagina();
				return true;
			},
		});

		this.barra = this.addStatusBarItem();
		this.barra.addClass('mod-clickable');
		this.barra.setAttr('aria-label', 'Go to page');
		this.registerDomEvent(this.barra, 'click', () => this.perguntarPagina());

		this.register(() => this.desligar());
		this.app.workspace.onLayoutReady(() => this.aplicar());
		const sincronizar = () => {
			if (!this.configuracoes.ativo) return;
			renderizarTudo(this.app.workspace);
			this.paginador.sincronizar(this.app.workspace);
			this.aoMudarPagina();
		};
		this.registerEvent(this.app.workspace.on('layout-change', sincronizar));
		this.registerEvent(this.app.workspace.on('file-open', sincronizar));
		this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.aoMudarPagina()));
		this.registerEvent(this.app.vault.on('rename', (arquivo, antigo) => this.renomear(arquivo, antigo)));
		this.registerEvent(this.app.vault.on('delete', (arquivo) => this.esquecer(arquivo.path)));

		this.registerDomEvent(window, 'keydown', (e) => this.paginador.notarTecla(e), { capture: true });
		this.registerDomEvent(document, 'keydown', (e) => {
			if (this.configuracoes.ativo) this.paginador.teclado(e, this.app.workspace);
		});
	}

	onunload() {
		this.salvarDepois.run();
	}

	async definirAtivo(ativo: boolean) {
		this.configuracoes.ativo = ativo;
		await this.salvar();
	}

	async salvar() {
		await this.saveData(this.configuracoes);
		this.aplicar();
	}

	ler(caminho: string): Posicao | undefined {
		return this.configuracoes.posicoes[caminho];
	}

	gravar(caminho: string, posicao: Posicao): void {
		this.configuracoes.posicoes[caminho] = posicao;
		this.salvarDepois();
	}

	aoMudarPagina(): void {
		if (!this.barra) return;
		const info = this.configuracoes.ativo && this.paginador.info(this.app.workspace);
		this.barra.toggle(!!info);
		if (info) this.barra.setText(`Page ${info.pagina} / ${info.total}`);
	}

	private renomear(arquivo: TAbstractFile, antigo: string) {
		const posicoes = this.configuracoes.posicoes;
		// renomear uma pasta muda o caminho de tudo dentro dela
		for (const caminho of Object.keys(posicoes)) {
			if (caminho !== antigo && !caminho.startsWith(`${antigo}/`)) continue;
			const novo = arquivo.path + caminho.slice(antigo.length);
			const posicao = posicoes[caminho];
			delete posicoes[caminho];
			if (posicao) posicoes[novo] = posicao;
			this.paginador.renomear(caminho, novo);
		}
		this.salvarDepois();
	}

	private esquecer(caminho: string) {
		const posicoes = this.configuracoes.posicoes;
		for (const c of Object.keys(posicoes)) {
			if (c === caminho || c.startsWith(`${caminho}/`)) delete posicoes[c];
		}
		this.salvarDepois();
	}

	private perguntarPagina() {
		const info = this.paginador.info(this.app.workspace);
		if (!info) return;
		new ModalPagina(this.app, info.pagina, info.total, (n) => {
			this.paginador.irParaNumero(this.app.workspace, n);
		}).open();
	}

	private aplicar() {
		if (!this.configuracoes.ativo) {
			this.desligar();
			return;
		}
		const c = this.configuracoes;
		this.paginador.guardarPosicoes();
		this.paginador.estilo = `${c.modo}|${c.colunas}|${c.largura}|${c.espaco}|${c.margem}`;
		this.paginador.travar = c.paginas;
		document.body.setCssProps({
			'--colunas-fixas-quantidade': c.modo === 'quantidade' ? String(c.colunas) : 'auto',
			'--colunas-fixas-largura-coluna': c.modo === 'largura' ? `${c.largura}rem` : 'auto',
			'--colunas-fixas-espaco': `${c.espaco}rem`,
			'--colunas-fixas-margem': `${c.margem}rem`,
		});
		document.body.addClass(CLASSE);
		document.body.toggleClass(CLASSE_SEM_NUMEROS, !c.numeros);
		renderizarTudo(this.app.workspace);
		this.paginador.sincronizar(this.app.workspace);
		this.aoMudarPagina();
	}

	private desligar() {
		document.body.removeClass(CLASSE, CLASSE_SEM_NUMEROS);
		document.body.setCssProps({
			'--colunas-fixas-quantidade': '',
			'--colunas-fixas-largura-coluna': '',
			'--colunas-fixas-espaco': '',
			'--colunas-fixas-margem': '',
		});
		restaurar(this.app.workspace);
		this.paginador.desligar();
		this.aoMudarPagina();
	}
}

class ModalPagina extends Modal {
	constructor(app: App, private atual: number, private total: number, private ir: (pagina: number) => void) {
		super(app);
	}

	onOpen() {
		this.setTitle('Go to page');
		let valor = String(this.atual);
		const confirmar = () => {
			const n = Number(valor);
			if (!Number.isInteger(n) || n < 1 || n > this.total) {
				new Notice(`Enter a page from 1 to ${this.total}.`);
				return;
			}
			this.close();
			this.ir(n);
		};

		new Setting(this.contentEl)
			.setName(`Page (1–${this.total})`)
			.addText((t) => {
				t.inputEl.type = 'number';
				t.inputEl.min = '1';
				t.inputEl.max = String(this.total);
				t.setValue(valor).onChange((v) => { valor = v; });
				t.inputEl.addEventListener('keydown', (e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						confirmar();
					}
				});
				window.setTimeout(() => t.inputEl.select());
			});

		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText('Go').setCta().onClick(confirmar));
	}

	onClose() {
		this.contentEl.empty();
	}
}
