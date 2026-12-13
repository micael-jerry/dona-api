#!/usr/bin/env node
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const diagramsDir = fileURLToPath(new URL('.', import.meta.url));
const srcDir = join(diagramsDir, 'src');

const PLANTUML_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';

function encode6bit(b) {
	return PLANTUML_ALPHABET[b & 0x3f];
}

function append3bytes(b1, b2, b3) {
	const c1 = b1 >> 2;
	const c2 = ((b1 & 0x3) << 4) | (b2 >> 4);
	const c3 = ((b2 & 0xf) << 2) | (b3 >> 6);
	const c4 = b3 & 0x3f;
	return encode6bit(c1) + encode6bit(c2) + encode6bit(c3) + encode6bit(c4);
}

function encodePlantUml(text) {
	const deflated = deflateRawSync(Buffer.from(text, 'utf-8'), { level: 9 });
	let encoded = '';
	for (let i = 0; i < deflated.length; i += 3) {
		if (i + 2 === deflated.length) {
			encoded += append3bytes(deflated[i], deflated[i + 1], 0);
		} else if (i + 1 === deflated.length) {
			encoded += append3bytes(deflated[i], 0, 0);
		} else {
			encoded += append3bytes(deflated[i], deflated[i + 1], deflated[i + 2]);
		}
	}
	return encoded;
}

async function renderSvg(source) {
	const encoded = encodePlantUml(source);
	const endpoints = [
		{
			url: `https://www.plantuml.com/plantuml/svg/${encoded}`,
			init: { method: 'GET', headers: { 'User-Agent': 'dona-api-diagram-renderer/1.0' } },
		},
		{
			url: 'https://kroki.io/plantuml/svg',
			init: {
				method: 'POST',
				headers: { 'Content-Type': 'text/plain; charset=utf-8', 'User-Agent': 'dona-api-diagram-renderer/1.0' },
				body: source,
			},
		},
	];

	let lastErr;
	for (const ep of endpoints) {
		for (let attempt = 1; attempt <= 2; attempt++) {
			try {
				const res = await fetch(ep.url, ep.init);
				const text = await res.text();
				if (res.ok && text.includes('<svg')) {
					return text;
				}
				lastErr = new Error(`HTTP ${res.status} from ${ep.url}: ${text.slice(0, 200)}`);
			} catch (err) {
				lastErr = err;
			}
		}
	}
	throw lastErr;
}

async function renderAll() {
	const files = (await readdir(srcDir)).filter((f) => f.endsWith('.puml')).sort();

	for (const file of files) {
		const pumlPath = join(srcDir, file);
		const outSvgPath = join(diagramsDir, `${basename(file, '.puml')}.svg`);
		const source = await readFile(pumlPath, 'utf-8');
		const svg = await renderSvg(source);

		await writeFile(outSvgPath, svg, 'utf-8');
		console.log(`Rendered ${file} -> ${basename(outSvgPath)} (${svg.length} bytes)`);
	}
}

renderAll().catch((err) => {
	console.error(err);
	process.exit(1);
});
