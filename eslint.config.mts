import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

export default defineConfig(
	globalIgnores([
		'node_modules',
		'dist',
		'esbuild.config.mjs',
		'version-bump.mjs',
		'scripts/**',
		// The dev harness and the engine checks run outside Obsidian; tsc still type-checks them.
		'dev/**',
		'tests/**',
		'versions.json',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: ['eslint.config.mts', 'manifest.json'],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.json'],
			},
		},
	},
	...obsidianmd.configs.recommended,
	{
		// The notebook surface is plain DOM on purpose: it also runs outside Obsidian, in dev/harness.html.
		files: ['src/view/**/*.ts'],
		rules: {
			'obsidianmd/prefer-create-el': 'off',
		},
	},
);
