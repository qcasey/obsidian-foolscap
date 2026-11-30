// Reading handwriting, so a notebook can be searched. The ink is never replaced or
// "converted": a model is shown a picture of a sheet and its answer is kept, hidden,
// alongside the ink (see model/markdown.ts).
//
// Three backends, chosen in settings: an Ollama server of your own, Claude through the
// Anthropic API, or anything that speaks the OpenAI chat API (OpenAI itself, a LiteLLM or
// OpenRouter gateway, LM Studio, an Ollama server's /v1). Nothing here imports Obsidian; the host passes in how to make a request,
// which in the app is requestUrl (no CORS, and the same on desktop and iPad).

export interface ReaderSettings {
	/** Which backend reads. One that is not filled in means reading is off. */
	aiProvider: 'ollama' | 'claude' | 'openai';
	ollamaUrl: string;
	ollamaVisionModel: string;
	/** Anthropic API key; stored in this plugin's data.json */
	anthropicApiKey: string;
	anthropicModel: string;
	/** Where an OpenAI-compatible server answers, up to and usually including /v1 */
	openaiUrl: string;
	/** Its key, if it wants one; stored in this plugin's data.json */
	openaiApiKey: string;
	/** The model to ask for. There is no default: every server names its own. */
	openaiModel: string;
}

export const DEFAULT_CLAUDE_MODEL = 'claude-opus-5-5';
export const DEFAULT_OLLAMA_MODEL = 'qwen3-vl';

export interface HttpRequest {
	url: string;
	method: 'POST';
	headers: Record<string, string>;
	body: string;
}

export interface HttpResponse {
	status: number;
	json: unknown;
}

export type Http = (req: HttpRequest) => Promise<HttpResponse>;

const TIMEOUT_MS = 120_000;
const NOTHING = '(nothing)';

const PROMPT = `This is a photograph of one page of a handwritten notebook. Transcribe the handwriting exactly as written.

- Keep the writer's line breaks, spelling and punctuation. Do not correct, summarise or add anything.
- Ignore the ruled lines of the paper and any drawings or doodles.
- If a word cannot be read, give your best reading of it.
- Reply with the transcription only, with no introduction and no Markdown formatting.
- If there is no handwriting to read, reply with exactly ${NOTHING}`;

function withTimeout<T>(p: Promise<T>, what: string): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => reject(new Error(`${what} took too long to answer`)), TIMEOUT_MS);
		p.then(
			(v) => {
				window.clearTimeout(timer);
				resolve(v);
			},
			(e: unknown) => {
				window.clearTimeout(timer);
				reject(e instanceof Error ? e : new Error(String(e)));
			},
		);
	});
}

function tidy(reply: string): string {
	// Some local models think aloud first, between tags; that is not the page.
	const text = reply.replace(/^\s*<think>[\s\S]*?<\/think>/i, '').trim();
	return text === NOTHING ? '' : text;
}

export class Reader {
	constructor(
		private readonly settings: () => ReaderSettings,
		private readonly http: Http,
	) {}

	/** Is a backend set up? */
	get enabled(): boolean {
		const s = this.settings();
		if (s.aiProvider === 'claude') return s.anthropicApiKey.trim() !== '';
		if (s.aiProvider === 'openai') return s.openaiUrl.trim() !== '' && s.openaiModel.trim() !== '';
		return s.ollamaUrl.trim() !== '';
	}

	get backend(): string {
		const p = this.settings().aiProvider;
		return p === 'claude' ? 'Claude' : p === 'openai' ? 'The reader' : 'Ollama';
	}

	/** Read one sheet. `jpegBase64` is the picture; the result is its text, empty if there is none. Throws a readable Error. */
	async read(jpegBase64: string): Promise<string> {
		if (!this.enabled) throw new Error('Handwriting reading is not set up in settings');
		const p = this.settings().aiProvider;
		return p === 'claude' ? this.claude(jpegBase64) : p === 'openai' ? this.openai(jpegBase64) : this.ollama(jpegBase64);
	}

	/**
	 * The OpenAI chat API, as OpenAI and a good many other servers speak it. Nothing is asked
	 * for beyond the model and the message: servers disagree about the name of the length
	 * limit and whether the temperature may be set, and all of them answer without either.
	 */
	private async openai(image: string): Promise<string> {
		const s = this.settings();
		// The address may be given with or without the last step of the way.
		const base = s.openaiUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
		const headers: Record<string, string> = { 'content-type': 'application/json' };
		const key = s.openaiApiKey.trim();
		if (key) headers.authorization = `Bearer ${key}`;
		const res = await withTimeout(
			this.http({
				url: `${base}/chat/completions`,
				method: 'POST',
				headers,
				body: JSON.stringify({
					model: s.openaiModel.trim(),
					messages: [
						{
							role: 'user',
							content: [
								{ type: 'text', text: PROMPT },
								{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image}` } },
							],
						},
					],
				}),
			}),
			'The reader',
		);
		const body = res.json as { choices?: { message?: { content?: unknown; refusal?: unknown } }[]; error?: { message?: unknown } | string } | null;
		const said = typeof body?.error === 'string' ? body.error : typeof body?.error?.message === 'string' ? body.error.message : '';
		if (res.status === 401) throw new Error('The reader rejected the API key');
		if (res.status === 404) throw new Error(`The reader has nothing at that address or does not know that model${said ? `: ${said}` : ''}`);
		if (res.status === 429) throw new Error('The reader is over its rate limit or out of credit; try again shortly');
		if (res.status >= 400) throw new Error(`The reader answered with error ${res.status}${said ? `: ${said}` : ''}`);
		const message = body?.choices?.[0]?.message;
		if (typeof message?.refusal === 'string' && message.refusal) throw new Error('The reader declined to read this page');
		// The answer is a string, or with some servers a list of parts.
		const content = message?.content;
		const text =
			typeof content === 'string'
				? content
				: Array.isArray(content)
					? (content as { type?: unknown; text?: unknown }[]).map((part) => (typeof part.text === 'string' ? part.text : '')).join('')
					: '';
		if (!text.trim()) throw new Error('The reader returned no answer; is it a model that can read images?');
		return tidy(text);
	}

	private async claude(image: string): Promise<string> {
		const s = this.settings();
		const res = await withTimeout(
			this.http({
				url: 'https://api.anthropic.com/v1/messages',
				method: 'POST',
				headers: {
					'content-type': 'application/json',
					'x-api-key': s.anthropicApiKey.trim(),
					'anthropic-version': '2023-06-01',
				},
				body: JSON.stringify({
					model: s.anthropicModel.trim() || DEFAULT_CLAUDE_MODEL,
					max_tokens: 4000,
					messages: [
						{
							role: 'user',
							content: [
								{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } },
								{ type: 'text', text: PROMPT },
							],
						},
					],
				}),
			}),
			'Claude',
		);
		if (res.status === 401) throw new Error('Claude rejected the API key');
		if (res.status === 403) throw new Error('This API key cannot use that model');
		if (res.status === 404) throw new Error('Claude does not know that model; check the model ID in settings');
		if (res.status === 429) throw new Error('Claude rate limit reached; try again shortly');
		const body = res.json as { content?: { type?: string; text?: string }[]; stop_reason?: string; error?: { message?: string } } | null;
		if (res.status >= 400) throw new Error(`Claude error ${res.status}${body?.error?.message ? `: ${body.error.message}` : ''}`);
		if (body?.stop_reason === 'refusal') throw new Error('Claude declined to read this page');
		const text = (body?.content ?? [])
			.filter((b) => b.type === 'text' && typeof b.text === 'string')
			.map((b) => b.text)
			.join('');
		if (!text.trim()) throw new Error('Claude returned no answer');
		return tidy(text);
	}

	private async ollama(image: string): Promise<string> {
		const s = this.settings();
		const base = s.ollamaUrl.trim().replace(/\/+$/, '');
		const res = await withTimeout(
			this.http({
				url: `${base}/api/generate`,
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					model: s.ollamaVisionModel.trim() || DEFAULT_OLLAMA_MODEL,
					prompt: PROMPT,
					images: [image],
					stream: false,
					options: { temperature: 0.1, num_predict: 2000 },
				}),
			}),
			'Ollama',
		);
		if (res.status >= 400) throw new Error(`Ollama ${res.status}`);
		const response = (res.json as { response?: unknown } | null)?.response;
		if (typeof response !== 'string') throw new Error('Ollama returned no answer');
		return tidy(response);
	}
}
