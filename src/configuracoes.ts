import { App, PluginSettingTab, Setting } from 'obsidian';
import type ColunasFixas from './main';
import type { Posicao } from './paginas';

export interface Configuracoes {
	ativo: boolean;
	colunas: number;
	// em rem
	espaco: number;
	margem: number;
	// trava a rolagem nas páginas
	paginas: boolean;
	numeros: boolean;
	// última página lida de cada arquivo, pelo caminho
	posicoes: Record<string, Posicao>;
}

export const PADRAO: Configuracoes = {
	ativo: true,
	colunas: 2,
	espaco: 3,
	margem: 2,
	paginas: true,
	numeros: true,
	posicoes: {},
};

export class AbaConfiguracoes extends PluginSettingTab {
	constructor(app: App, private plugin: ColunasFixas) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		const c = this.plugin.configuracoes;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Enable columns')
			.setDesc('Lay out reading view in columns. Also available as a command.')
			.addToggle((t) => t.setValue(c.ativo).onChange(async (v) => {
				await this.plugin.definirAtivo(v);
			}));

		new Setting(containerEl)
			.setName('Lock to pages')
			.setDesc('Scroll one screen of columns at a time (mouse wheel, touch, arrow keys, page up/down, space). The j and k keys move between pages either way.')
			.addToggle((t) => t.setValue(c.paginas).onChange(async (v) => {
				c.paginas = v;
				await this.plugin.salvar();
			}));

		new Setting(containerEl)
			.setName('Show page numbers')
			.setDesc('Number each page in its bottom margin. The status bar shows the current page; click it to jump to another page.')
			.addToggle((t) => t.setValue(c.numeros).onChange(async (v) => {
				c.numeros = v;
				await this.plugin.salvar();
			}));

		new Setting(containerEl)
			.setName('Number of columns')
			.addSlider((s) => s.setLimits(1, 4, 1).setValue(c.colunas).onChange(async (v) => {
				c.colunas = v;
				await this.plugin.salvar();
			}));

		new Setting(containerEl)
			.setName('Column gap')
			.setDesc('Space between columns, in rem.')
			.addSlider((s) => s.setLimits(0, 6, 0.5).setValue(c.espaco).onChange(async (v) => {
				c.espaco = v;
				await this.plugin.salvar();
			}));

		new Setting(containerEl)
			.setName('Vertical margin')
			.setDesc('Space above and below each screen of columns, in rem.')
			.addSlider((s) => s.setLimits(0, 6, 0.5).setValue(c.margem).onChange(async (v) => {
				c.margem = v;
				await this.plugin.salvar();
			}));
	}
}
