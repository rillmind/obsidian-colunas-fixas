import { App, PluginSettingTab, Setting } from 'obsidian';
import type ColunasFixas from './main';
import type { Posicao } from './paginas';

// 'quantidade': sempre `colunas` colunas, que se esticam com o painel;
// 'largura': colunas de cerca de `largura` rem, quantas couberem no painel
export type ModoColunas = 'quantidade' | 'largura';

export interface Configuracoes {
	ativo: boolean;
	modo: ModoColunas;
	colunas: number;
	// em rem
	largura: number;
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
	modo: 'quantidade',
	colunas: 2,
	largura: 30,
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

		const quantidade = new Setting(containerEl)
			.setName('Number of columns')
			.addSlider((s) => s.setLimits(1, 6, 1).setValue(c.colunas).onChange(async (v) => {
				c.colunas = v;
				await this.plugin.salvar();
			}));

		const largura = new Setting(containerEl)
			.setName('Column width')
			.setDesc('Minimum width of each column, in rem; the columns grow a little to fill the pane. Around 30 to 40 rem is a comfortable line length.')
			.addSlider((s) => s.setLimits(10, 60, 1).setValue(c.largura).onChange(async (v) => {
				c.largura = v;
				await this.plugin.salvar();
			}));

		const mostrarModo = () => {
			quantidade.settingEl.toggle(c.modo === 'quantidade');
			largura.settingEl.toggle(c.modo === 'largura');
		};

		const modo = new Setting(containerEl)
			.setName('Column layout')
			.setDesc('Fixed number: always the same number of columns, as wide as the pane allows. Fixed width: columns of about the chosen width, as many as fit in the pane.')
			.addDropdown((d) => d
				.addOption('quantidade', 'Fixed number of columns')
				.addOption('largura', 'Fixed column width')
				.setValue(c.modo)
				.onChange(async (v) => {
					c.modo = v as ModoColunas;
					mostrarModo();
					await this.plugin.salvar();
				}));
		// o seletor vem antes das duas opções
		containerEl.insertBefore(modo.settingEl, quantidade.settingEl);
		mostrarModo();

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
